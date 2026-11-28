"use client";
import { feedDeniedNote } from "@/lib/marketFeed";
import { MetricStrip } from "@/ui/trading";
import { useRouter, useSearchParams, usePathname } from "next/navigation";
import { useMemo, useState } from "react";
import { CANDIDATE_LIFECYCLE_STATES, CANDIDATE_PAGE_SIZE, CANDIDATE_SOURCES, type CandidateView } from "@twins/api-contracts";
import { useCandidates, useScans } from "@/api/hooks";
import { deriveState } from "@/state/dataState";
import { formatIst } from "@/lib/format";
import { Banner, Button, PageHead } from "@/ui/primitives";
import { DataRegion } from "@/ui/state";
import { DataTable } from "@/ui/table";
import { ScanNowPanel } from "./ScanNowPanel";
import { AdminIdeaForm } from "./AdminIdeaForm";
import { AdminReviewQueue } from "./AdminReviewQueue";
import { AutoReleaseRule } from "./AutoReleaseRule";
import { CandidateLink, CandidateStateBadge, DataSourceBadge, LoadedAt, Section, SOURCE_LABEL, SourceBadge, entryText, label, num, targetsText } from "./parts";
import { Explain } from "@/ui/primitives";

const pageOf = (v: string | null): number => { const n = /^\d{1,4}$/.test(v ?? "") ? Number(v) : 1; return n >= 1 ? n : 1; };

/** Opportunity Discovery: candidates from BOTH origins, always labelled. Source and state filters and paging are SERVER-side (the API's own parameters); the text filter only narrows the rows already loaded and says so. */
export function OpportunitiesScreen() {
  const router = useRouter(), path = usePathname(), params = useSearchParams();
  const source = CANDIDATE_SOURCES.find((s) => s === params.get("source")), state = CANDIDATE_LIFECYCLE_STATES.find((s) => s === params.get("state")), page = pageOf(params.get("page"));
  const [text, setText] = useState("");
  const set = (k: string, v: string | null): void => { const n = new URLSearchParams(params.toString()); if (v) n.set(k, v); else n.delete(k); if (k !== "page") n.delete("page"); const s = n.toString(); router.replace(s ? `${path}?${s}` : path); };
  const q = useCandidates({ ...(source ? { source } : {}), ...(state ? { state } : {}), limit: CANDIDATE_PAGE_SIZE, offset: (page - 1) * CANDIDATE_PAGE_SIZE });
  const scans = useScans(1);
  const all = useMemo(() => q.data?.candidates ?? [], [q.data]), needle = text.trim().toLowerCase();
  const rows = useMemo(() => (needle ? all.filter((c) => `${c.underlying} ${c.setup ?? ""}`.toLowerCase().includes(needle)) : all), [all, needle]);
  const dataState = deriveState({ loading: q.isLoading, error: q.error, hasData: !!q.data, empty: all.length === 0 });
  const lastScan = scans.data?.scans[0];
  return (
    <>
      <PageHead eyebrow="Trade" title="Opportunities" art="pattern-discovery" subtitle="Scanner candidates from the latest scans, with their evidence and skip reasons." status={<span className="badge b-neutral" title="A candidate is a proposal for research, not a recommendation">PROPOSALS</span>} facts={lastScan ? <><span>Latest scan <b>{label(lastScan.kind)}</b></span><span>{formatIst(lastScan.startedAt)}</span><DataSourceBadge dataSource={lastScan.dataSource} /></> : undefined}><p>Candidates are proposals for research, found by the independent opportunity engine or parsed from Telegram. None carries an order, an approval or a size.</p></PageHead>
      <div className="grid">
        {lastScan && lastScan.dataSource === "FIXTURE" && <Banner label="FIXTURE">The latest scan ran on synthetic fixture data, not a market. Candidates from it are not live opportunities.</Banner>}
        {scans.data && <details className="more" data-testid="scanner-fold"><summary>Scanner: run a scan, and why instruments were passed over</summary><ScanNowPanel lastScan={lastScan} /></details>}
        {scans.data && <AdminReviewQueue />}
        {scans.data && <AutoReleaseRule />}
        {scans.data && <details className="more" data-testid="idea-fold"><summary>Submit an idea of your own</summary><AdminIdeaForm /></details>}
        <MetricStrip label="Candidates on this page" items={[
          { label: "On this page", value: q.data ? <span className="num">{all.length}</span> : <span className="muted">—</span>, sub: `page ${page}` },
          { label: "Ready for decision", value: q.data ? <span className="num">{all.filter((c) => c.state === "READY_FOR_DECISION").length}</span> : <span className="muted">—</span> },
          { label: "Researching", value: q.data ? <span className="num">{all.filter((c) => c.state === "IN_RESEARCH").length}</span> : <span className="muted">—</span> },
          { label: "From Telegram", value: q.data ? <span className="num">{all.filter((c) => c.source === "TELEGRAM").length}</span> : <span className="muted">—</span> },
          { label: "Fixture-backed", value: q.data ? <span className="num">{all.filter((c) => c.dataSource === "FIXTURE").length}</span> : <span className="muted">—</span>, sub: "synthetic data", tone: "muted" },
        ]} />
        <Section id="cand-h" title="Candidates" aside={<LoadedAt updatedAt={q.dataUpdatedAt} />}>
          <div className="fbar mb-3.5">
          <div className="seg" role="group" aria-label="Quick views">
            {([["All", null, null], ["Ready for a decision", null, "READY_FOR_DECISION"], ["In research", null, "IN_RESEARCH"], [SOURCE_LABEL["TELEGRAM"] ?? "Telegram", "TELEGRAM", null], [SOURCE_LABEL["INDEPENDENT"] ?? "Independent", "INDEPENDENT", null], [SOURCE_LABEL["ADMIN_IDEA"] ?? "Administrator's idea", "ADMIN_IDEA", null]] as const).map(([t, src, st]) => {
              const on = (src ?? null) === (source ?? null) && (st ?? null) === (state ?? null);
              return <Button key={t} aria-pressed={on} onClick={() => { const n = new URLSearchParams(); if (src) n.set("source", src); if (st) n.set("state", st); const q2 = n.toString(); router.replace(q2 ? `${path}?${q2}` : path); }}>{t}</Button>;
            })}
          </div>
          <form className="cluster end" onSubmit={(e) => e.preventDefault()} aria-label="Candidate filters">
            <div className="field"><label htmlFor="f-source">Origin</label>
              <select id="f-source" className="input" value={source ?? ""} onChange={(e) => set("source", e.target.value || null)}><option value="">Both origins</option>{CANDIDATE_SOURCES.map((s) => <option key={s} value={s}>{SOURCE_LABEL[s]}</option>)}</select></div>
            <div className="field"><label htmlFor="f-state">Lifecycle state</label>
              <select id="f-state" className="input" value={state ?? ""} onChange={(e) => set("state", e.target.value || null)}><option value="">Any state</option>{CANDIDATE_LIFECYCLE_STATES.map((s) => <option key={s} value={s}>{label(s)}</option>)}</select></div>
            <div className="field"><label htmlFor="f-text">Find in this page</label>
              <input id="f-text" className="input" value={text} onChange={(e) => setText(e.target.value)} placeholder="Instrument or setup" autoComplete="off" maxLength={40} /><div className="xs muted">Narrows the {all.length} loaded rows only; it does not search the backend.</div></div>
            {(source || state || text) && <Button onClick={() => { setText(""); const p = path; router.replace(p); }}>Clear filters</Button>}
          </form>
          </div>
          <DataRegion state={dataState} what="candidates" deniedNote={feedDeniedNote(q.error)} emptyHint={source || state ? "No candidates match these filters. Clear a filter to see more." : "No candidates have been found yet. The scanner records candidates when a scan finds a setup, and Telegram candidates appear when a channel claim qualifies."} onRetry={() => void q.refetch()}>
            {rows.length === 0 ? <p className="muted" role="status">No loaded row matches “{text}”. Clear the text filter, or move to another page.</p> : (
              <DataTable<CandidateView> caption="Candidates" rows={rows} rowKey={(c) => c.id} columns={[
                { key: "inst", header: "Instrument", render: (c) => <div className="cell-stack"><span><span className={`tr-side sm ${c.side === "BUY" ? "buy" : "sell"}`} title={c.side}>{c.side === "BUY" ? "Buy" : "Sell"}</span> <CandidateLink c={c} /></span><span className="xs muted">{c.setup ? label(c.setup) : "setup not provided"}</span></div> },
                { key: "src", header: "Origin and data", render: (c) => <div className="cluster g6"><SourceBadge source={c.source} /><DataSourceBadge dataSource={c.dataSource} /></div> },
                { key: "lv", header: "Entry · stop · targets", hideOnMobile: true, render: (c) => <div className="lv-cell"><span className="num">entry {entryText(c)}</span><span className="xs muted num">stop {num(c.stopLoss)} · targets {targetsText(c.targets)}</span></div> },
                { key: "rank", header: "Rank (backend)", hideOnMobile: true, align: "right", render: (c) => <span className="num">{num(c.rankScore)}</span> },
                { key: "state", header: "State", render: (c) => <CandidateStateBadge state={c.state} /> },
                { key: "seen", header: "Found", hideOnMobile: true, render: (c) => <span className="xs">{formatIst(c.createdAt)}</span> },
              ]} />
            )}
            <nav aria-label="Candidate pages" className="cluster nowrap g10 mt-3.5">
              <Button disabled={page <= 1} onClick={() => set("page", page <= 2 ? null : String(page - 1))}>Previous</Button>
              <span className="small" aria-live="polite">Page {page}</span>
              <Button disabled={all.length < CANDIDATE_PAGE_SIZE} onClick={() => set("page", String(page + 1))}>Next</Button>
            </nav>
          </DataRegion>
        </Section>
        <Explain className="small muted">Decision status and risk checks belong to a decision, not a candidate: open a candidate to see the decisions linked to it. Rows are ordered by the backend.</Explain>
      </div>
    </>
  );
}
