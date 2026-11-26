"use client";
import Link from "next/link";
import { useRouter, usePathname, useSearchParams } from "next/navigation";
import type { Role } from "@twins/api-contracts";
import { PLAYBOOK_PAGE_SIZE, usePlaybooks } from "@/api/strategyHooks";
import type { PlaybookSummaryT } from "@/api/strategyTypes";
import { deriveState } from "@/state/dataState";
import { formatIst } from "@/lib/format";
import { Button, PageHead } from "@/ui/primitives";
import { useState } from "react";
import { FilterTabs, KV2, MasterDetail, Note, RefToolbar, ReviewPanel, RSection, SearchBox, StatusPill, revealDetail } from "@/ui/reference";
import { DataRegion } from "@/ui/state";
import { DataTable } from "@/ui/table";
import { StepTrack } from "@/ui/workstation";
import { LoadedAt, label } from "@/components/desk/parts";

const pageOf = (v: string | null): number => { const n = /^\d{1,4}$/.test(v ?? "") ? Number(v) : 1; return n >= 1 ? n : 1; };
const ver = (v: number | null): string => (v === null ? "none" : `v${v}`);

/** Playbooks Explorer: versioned strategy playbooks as the backend holds them. Read-only; nothing is created, sample-filled or activated here, and an empty list is shown as empty. Paging uses the API's own limit and offset. */
export function PlaybooksScreen({ role }: { role: Role }) {
  const router = useRouter(), path = usePathname(), params = useSearchParams(), page = pageOf(params.get("page"));
  const q = usePlaybooks({ limit: PLAYBOOK_PAGE_SIZE, offset: (page - 1) * PLAYBOOK_PAGE_SIZE }), rows = q.data?.playbooks ?? [];
  const st = deriveState({ loading: q.isLoading, error: q.error, hasData: !!q.data, empty: rows.length === 0 });
  const go = (p: number): void => router.replace(p <= 1 ? path : `${path}?page=${p}`);
  const [kind, setKind] = useState<string>("all"), [text, setText] = useState(""), [pick, setPick] = useState<string | null>(null), needle = text.trim().toLowerCase();
  const kinds = [...new Set(rows.map((p) => p.sourceKind))], shown = rows.filter((p) => (kind === "all" || p.sourceKind === kind) && (!needle || p.name.toLowerCase().includes(needle))), cur = shown.find((p) => p.id === pick) ?? shown[0] ?? null;
  return (
    <>
      <PageHead eyebrow="Research workspace" title="Playbooks" subtitle="Versioned strategy playbooks, their lifecycle state and drift." status={<span className="badge b-neutral">Read-only</span>}><p>Versioned strategy playbooks and where each one stands. Read-only: activation, retirement and editing are never done here.</p></PageHead>
      <RefToolbar label="Playbook filters" tabs={<FilterTabs label="Playbook kinds" value={kind} onChange={(v) => { setKind(v); setPick(null); }} items={[{ id: "all", label: "All playbooks", count: q.data ? rows.length : null }, ...kinds.map((k) => ({ id: k, label: label(k).toLowerCase().replace(/^./, (c) => c.toUpperCase()), count: rows.filter((p) => p.sourceKind === k).length, icon: "book" }))]} />}>
        <SearchBox id="pb-q" label="Search playbooks" placeholder="Search playbooks…" value={text} onChange={(v) => { setText(v); setPick(null); }} />
      </RefToolbar>
      <div className="grid">
        <Note tone="info" icon="info">Read-only. A playbook state describes a record. It does not enable, disable or size anything, and live trading is disabled. Nothing is generated or filled in when no playbook exists.</Note>
        <DataRegion state={st} what="playbooks" emptyHint={page > 1 ? "No playbooks on this page. Go back to the first page." : "No playbook has been recorded. Playbooks are created by an owner-run process outside this application; none is created or sample-filled here."} onRetry={() => void q.refetch()}>
          <MasterDetail listLabel="Playbooks" detailId="pb-review" list={
            <RSection n={1} icon="book" title="Playbooks" id="pb-h" className="page-block" aside={<LoadedAt updatedAt={q.dataUpdatedAt} />}>
              {shown.length === 0 ? <p className="small muted m-0" role="status">No playbook on this page matches.</p> : (
              <DataTable<PlaybookSummaryT> wide caption="Playbooks" rows={shown} rowKey={(p) => p.id} selectedKey={cur?.id} columns={[
                { key: "n", header: "Playbook", wrap: true, render: (p) => <span className="cluster g6"><Link href={`/strategies/${p.id}`}><b>{p.name}</b></Link><button type="button" className="btn sm" aria-pressed={cur?.id === p.id} aria-label={`Preview ${p.name}`} onClick={() => { setPick(p.id); revealDetail("pb-review"); }}>Preview</button><span className="xs muted only-phone">{label(p.sourceKind)} · {p.versions} {p.versions === 1 ? "version" : "versions"}</span></span> },
                { key: "k", header: "Kind", hideOnMobile: true, render: (p) => <span className="badge b-neutral">{label(p.sourceKind)}</span> },
                { key: "v", header: "Versions", align: "right", hideOnMobile: true, render: (p) => <span className="num">{p.versions}</span> },
                { key: "a", header: "Active version", hideOnMobile: true, render: (p) => ver(p.activeVersion) },
                { key: "l", header: "Latest version", hideOnMobile: true, render: (p) => ver(p.latestVersion) },
                { key: "c", header: "Created", render: (p) => <span className="xs">{formatIst(p.createdAt)}</span> },
              ]} />)}
              <nav aria-label="Playbook pages" className="cluster nowrap g10 mt-3.5">
                <Button disabled={page <= 1} onClick={() => go(page - 1)}>Previous</Button>
                <span className="small" aria-live="polite">Page {page}</span>
                <Button disabled={rows.length < PLAYBOOK_PAGE_SIZE} onClick={() => go(page + 1)}>Next</Button>
              </nav>
            </RSection>
          } detail={cur ? (
            <ReviewPanel kind="Playbook Review" label={`Playbook review: ${cur.name}`} status={<StatusPill tone={cur.activeVersion !== null ? "ok" : "neutral"}>{cur.activeVersion !== null ? `Active v${cur.activeVersion}` : "No active version"}</StatusPill>} title={cur.name} meta={<span>created {formatIst(cur.createdAt)}</span>}
              footer={<div className="ractrow"><Link className="btn primary" href={`/strategies/${cur.id}`}>Open playbook</Link></div>}>
              <RSection n={1} icon="book" title="Playbook overview" as="h3"><KV2 label="Playbook overview" items={[["Kind", label(cur.sourceKind)], ["Versions", String(cur.versions)], ["Active version", ver(cur.activeVersion)], ["Latest version", ver(cur.latestVersion)]]} /></RSection>
              <RSection n={2} icon="arrow" title="Version lifecycle" id="pb-l" as="h3">
                <StepTrack label="Playbook version states" steps={[{ name: "Draft", state: "todo", note: "recorded" }, { name: "Evaluating", state: "todo", note: "out-of-sample" }, { name: "Active", state: "todo", note: "set by the owner" }, { name: "Retired or rolled back", state: "todo", note: "kept, never edited" }]} />
                <Note tone="neutral">States are moved by the owner outside this application. A version never changes once recorded.</Note>
              </RSection>
              <RSection n={3} icon="trend" title="Performance" as="h3"><Note tone="neutral">{role === "TRADER" ? <>Strategy performance (fixture-backed, with sample sizes) is in <Link href="/insights">Learning Insights</Link>.</> : "Strategy performance is private to a trading account and is not shown here."}</Note></RSection>
            </ReviewPanel>
          ) : <p className="rempty">Choose Preview on a playbook to see it here.</p>} />
        </DataRegion>
      </div>
    </>
  );
}
