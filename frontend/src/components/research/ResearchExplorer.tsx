"use client";
import { feedDeniedNote } from "@/lib/marketFeed";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useMemo, useState } from "react";
import { CANDIDATE_LIFECYCLE_STATES, CANDIDATE_PAGE_SIZE, CANDIDATE_SOURCES, type CandidateView } from "@twins/api-contracts";
import { useCandidates } from "@/api/hooks";
import { deriveState } from "@/state/dataState";
import { formatIst } from "@/lib/format";
import { Button, PageHead } from "@/ui/primitives";
import { TradeLevels } from "@/ui/trading";
import { FilterTabs, KV2, MasterDetail, Note, RefToolbar, ReviewPanel, RSection, SearchBox, revealDetail } from "@/ui/reference";
import { DataRegion } from "@/ui/state";
import { DataTable } from "@/ui/table";
import { CandidateStateBadge, DataSourceBadge, LoadedAt, SOURCE_LABEL, SourceBadge, instrumentLabel, label } from "@/components/desk/parts";
import { AgentRegistry } from "./AgentRegistry";

const QV = [{ id: "all", label: "All", src: null, st: null, tone: "neutral", icon: undefined }, { id: "ready", label: "Ready for a decision", src: null, st: "READY_FOR_DECISION", tone: "ok", icon: "okcircle" },
  { id: "research", label: "In research", src: null, st: "IN_RESEARCH", tone: "pending", icon: "clock" }, { id: "tg", label: SOURCE_LABEL["TELEGRAM"] ?? "Telegram", src: "TELEGRAM", st: null, tone: "info", icon: "send" },
  { id: "ind", label: SOURCE_LABEL["INDEPENDENT"] ?? "Independent", src: "INDEPENDENT", st: null, tone: "info", icon: "target" }] as const;
const pageOf = (v: string | null): number => { const n = /^\d{1,4}$/.test(v ?? "") ? Number(v) : 1; return n >= 1 ? n : 1; };

/**
 * Research candidate explorer. Source, state and paging are SERVER-side (the candidate API's own parameters). The list carries no research result, so no assessment is shown here and no package is requested per row:
 * a package is requested only when a candidate is opened.
 */
export function ResearchExplorer() {
  const router = useRouter(), path = usePathname(), params = useSearchParams();
  const source = CANDIDATE_SOURCES.find((s) => s === params.get("source")), state = CANDIDATE_LIFECYCLE_STATES.find((s) => s === params.get("state")), page = pageOf(params.get("page"));
  const [text, setText] = useState("");
  const set = (k: string, v: string | null): void => { const n = new URLSearchParams(params.toString()); if (v) n.set(k, v); else n.delete(k); if (k !== "page") n.delete("page"); const s = n.toString(); router.replace(s ? `${path}?${s}` : path); };
  const q = useCandidates({ ...(source ? { source } : {}), ...(state ? { state } : {}), limit: CANDIDATE_PAGE_SIZE, offset: (page - 1) * CANDIDATE_PAGE_SIZE });
  const all = useMemo(() => q.data?.candidates ?? [], [q.data]), needle = text.trim().toLowerCase();
  const rows = useMemo(() => (needle ? all.filter((c) => `${c.underlying} ${c.setup ?? ""}`.toLowerCase().includes(needle)) : all), [all, needle]);
  const dataState = deriveState({ loading: q.isLoading, error: q.error, hasData: !!q.data, empty: all.length === 0 });
  const [pick, setPick] = useState<string | null>(null), cur = rows.find((c) => c.id === pick) ?? rows[0] ?? null;
  const qv = QV.find((x) => (x.src ?? null) === (source ?? null) && (x.st ?? null) === (state ?? null))?.id ?? "custom";
  return (
    <>
      <PageHead eyebrow="Research workspace" title="Research" art="research-intelligence" subtitle="Research packages behind each candidate: agent verdicts, contradictions and evidence." status={<span className="badge b-neutral" title="Research is evidence; it never approves">Evidence only</span>}><p>Open a candidate to read its research package: what each research agent concluded, what is missing, and where the evidence came from. Research is evidence, never an approval.</p></PageHead>
      <RefToolbar label="Candidate filters" tabs={<FilterTabs label="Quick views" value={qv} onChange={(v) => { const x = QV.find((z) => z.id === v); const n = new URLSearchParams(); if (x?.src) n.set("source", x.src); if (x?.st) n.set("state", x.st); const q2 = n.toString(); router.replace(q2 ? `${path}?${q2}` : path); }}
        items={QV.map((x) => ({ id: x.id, label: x.label, tone: x.tone, icon: x.icon, ...(x.id === "all" && q.data ? { count: all.length } : {}) }))} />}>
        <SearchBox id="rf-text" label="Find in this page" placeholder="Instrument or setup" value={text} onChange={setText} maxLength={40} />
        <div className="rsort"><label htmlFor="rf-source" className="sr">Origin</label><select id="rf-source" className="rsort-s" value={source ?? ""} onChange={(e) => set("source", e.target.value || null)}><option value="">Both origins</option>{CANDIDATE_SOURCES.map((s2) => <option key={s2} value={s2}>{SOURCE_LABEL[s2]}</option>)}</select></div>
        <div className="rsort"><label htmlFor="rf-state" className="sr">Lifecycle state</label><select id="rf-state" className="rsort-s" value={state ?? ""} onChange={(e) => set("state", e.target.value || null)}><option value="">Any state</option>{CANDIDATE_LIFECYCLE_STATES.map((s2) => <option key={s2} value={s2}>{label(s2)}</option>)}</select></div>
        {(source || state || text) && <Button onClick={() => { setText(""); router.replace(path); }}>Clear filters</Button>}
      </RefToolbar>
      <div className="grid">
        <Note tone="info" icon="info">Evidence only. A research assessment is not a decision and cannot approve, reject or execute anything. Assessments are not shown in this list: the candidate API does not return them, so each package is read when you open the candidate. The search narrows the {all.length} loaded rows only; it does not search the backend.</Note>
        <DataRegion state={dataState} what="candidates" deniedNote={feedDeniedNote(q.error)} emptyHint={source || state ? "No candidates match these filters. Clear a filter to see more." : "No candidates have been found yet, so there is nothing to research."} onRetry={() => void q.refetch()}>
          <MasterDetail listLabel="Research candidates" detailId="rc-review" list={<>
            <RSection n={1} icon="search" title="Candidates" id="rc-h" className="page-block" aside={<LoadedAt updatedAt={q.dataUpdatedAt} />}>
              {rows.length === 0 ? <p className="muted" role="status">No loaded row matches “{text}”. Clear the text filter, or move to another page.</p> : (
                <DataTable<CandidateView> wide caption="Research candidates" rows={rows} rowKey={(c) => c.id} selectedKey={cur?.id} columns={[
                  { key: "c", header: "Candidate", render: (c) => <><Link href={`/research/${c.id}`}><b>{instrumentLabel(c)}</b></Link><span className="xs muted only-phone">{SOURCE_LABEL[c.source]} · {label(c.state)}</span></> }, 
                  { key: "o", header: "Open", render: (c) => <span className="cluster nowrap g6"><button type="button" className="btn sm" aria-pressed={cur?.id === c.id} onClick={() => { setPick(c.id); revealDetail("rc-review"); }} aria-label={`Preview ${instrumentLabel(c)}`}>Preview</button><Link href={`/research/${c.id}`} aria-label={`Open research workspace for ${instrumentLabel(c)}`}>Open</Link></span> }, { key: "s", header: "Origin", render: (c) => <SourceBadge source={c.source} /> },
                  { key: "st", header: "Lifecycle state", render: (c) => <CandidateStateBadge state={c.state} /> }, { key: "a", header: "Research attempts", align: "right", render: (c) => <span className="num">{c.researchAttempts}</span> },
                  { key: "d", header: "Data", render: (c) => <DataSourceBadge dataSource={c.dataSource} /> }, { key: "t", header: "Found", render: (c) => formatIst(c.createdAt) },
                ]} />
              )}
              <nav aria-label="Candidate pages" className="cluster nowrap g10 mt-3.5">
                <Button disabled={page <= 1} onClick={() => set("page", page <= 2 ? null : String(page - 1))}>Previous</Button><span className="small" aria-live="polite">Page {page}</span><Button disabled={all.length < CANDIDATE_PAGE_SIZE} onClick={() => set("page", String(page + 1))}>Next</Button>
              </nav>
            </RSection>
          </>} detail={cur ? (
            <ReviewPanel kind="Candidate Review" label={`Candidate review: ${instrumentLabel(cur)}`} testId="rc-review-panel" status={<CandidateStateBadge state={cur.state} />} title={<>{cur.underlying} –</>} titleTag={`${cur.side}${cur.optionType ? ` ${cur.optionType}` : ""}`}
              meta={<><span>{SOURCE_LABEL[cur.source]}</span><span>found {formatIst(cur.createdAt)}</span></>} footer={<div className="ractrow"><Link className="btn primary" href={`/research/${cur.id}`}>Open research workspace</Link></div>}>
              <RSection n={1} icon="bars" title="Candidate overview" as="h3"><KV2 label="Candidate overview" items={[["Exchange", cur.exchange], ["Origin", SOURCE_LABEL[cur.source] ?? cur.source], ["Setup", cur.setup ? label(cur.setup) : "not provided"], ["Contract", cur.strike !== null && cur.optionType ? `${cur.strike} ${cur.optionType}` : "no contract chosen"], ["Expiry", cur.expiry ?? "—"], ["Data", cur.dataSource]]} /></RSection>
              <RSection n={2} icon="target" title="Entry, Target & Stop Loss" as="h3"><TradeLevels side={cur.side} entryLow={cur.entryLow} entryHigh={cur.entryHigh} stopLoss={cur.stopLoss} targets={cur.targets} caption="Levels as recorded" /></RSection>
              <RSection n={3} icon="brain" title="Research status" as="h3"><KV2 label="Research status" items={[["Lifecycle", label(cur.state)], ["Attempts", String(cur.researchAttempts)], ["Expires", formatIst(cur.expiresAt)], ["Rank (backend)", cur.rankScore === null ? "not provided" : String(cur.rankScore)]]} />
                <Note tone="neutral">The package itself (verdicts, contradictions, evidence) is read when you open the workspace.</Note></RSection>
            </ReviewPanel>
          ) : <p className="rempty">Choose Preview on a candidate to see it here.</p>} />
        </DataRegion>
        <AgentRegistry />
      </div>
    </>
  );
}
