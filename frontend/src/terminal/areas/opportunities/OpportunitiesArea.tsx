"use client";
/**
 * ADMIN · Opportunities (terminal). Replaces the classic OpportunitiesScreen and what it composes (ScanNowPanel, AdminReviewQueue, AutoReleaseRule, AdminIdeaForm) plus the classic
 * OpportunityDetail (as a drawer) and, as an extra tab, the option chain and options analytics. Candidates come from BOTH origins and are always labelled; the origin and state filters
 * and the paging are SERVER-side (the API's own parameters, exactly as classic); the text filter only narrows the rows already loaded and says so. A candidate is a proposal for research:
 * nothing here orders, sizes or approves a trade. Writes (scan now, admin idea, review, auto-release) use the same hooks and bodies as the classic screens. NOTES.md lists every capability.
 */
import { useMemo, useState } from "react";
import { CANDIDATE_LIFECYCLE_STATES, CANDIDATE_PAGE_SIZE, CANDIDATE_SOURCES, type PublicUser } from "@twins/api-contracts";
import { useCandidates, useScans } from "@/api/hooks";
import { useReviewQueue } from "@/api/adminReviewHooks";
import { formatIst } from "@/lib/format";
import { OPPORTUNITY_DETAIL } from "@/nav/registry";
import { SOURCE_LABEL, entryText, instrumentLabel, label, num, targetsText } from "@/components/desk/parts";
import { Badge, Button, Callout, DataTable, EmptyState, Freshness, Metric, Metrics, PageHeader, Panel, SelectField, TabPanel, Tabs, TextField } from "@/ds/components";
import { CandidateDrawer } from "./CandidateDrawer";
import { ScanTab, scanSentence } from "./ScanTab";
import { IdeaTab } from "./IdeaTab";
import { ReviewTab } from "./ReviewTab";
import { AutoReleaseTab } from "./AutoReleaseTab";
import { DataTag, FeedAsync, SideTag, SourceTag, StateTag, iso } from "./shared";
import "./opportunities.css";

export const PATHS = ["/opportunities"];
type Tab = "candidates" | "scan" | "ideas" | "review" | "auto";

export function OpportunitiesArea({ user, path }: { user: PublicUser; path: string }) {
  const [tab, setTab] = useState<Tab>("candidates");
  const [openId, setOpenId] = useState<string | null>(() => (OPPORTUNITY_DETAIL.test(path) ? path.slice("/opportunities/".length) : null));
  const scans = useScans(1), review = useReviewQueue(), last = scans.data?.scans[0];
  const open = (id: string) => { setTab("candidates"); setOpenId(id); };
  return (
    <>
      <PageHeader title="Opportunities" subtitle="Scanner, Telegram and administrator candidates with their evidence and skip reasons. A candidate is a proposal for research, not a recommendation: none carries an order, an approval or a size."
        meta={<span className="ds-status"><Badge tone="info">Paper trading only</Badge>{last && <><span className="ds-muted ds-small">Latest scan {label(last.kind).toLowerCase()} · {formatIst(last.startedAt)}</span><DataTag dataSource={last.dataSource} /></>}</span>} />
      {last?.dataSource === "FIXTURE" && <Callout tone="warn"><strong>Contains test data.</strong> The latest scan ran on synthetic fixture data, not a market. Candidates from it are not live opportunities.</Callout>}
      <Tabs label="Opportunities sections" value={tab} onChange={setTab} tabs={[
        { id: "candidates", label: "Candidates" }, { id: "scan", label: "Scan now" }, { id: "ideas", label: "Admin ideas" },
        { id: "review", label: "Review queue", count: review.data ? review.data.pending.length : null }, { id: "auto", label: "Auto-release rule" },
      ]} />
      <TabPanel id={tab}>
        {tab === "candidates" && <CandidatesTab onOpen={setOpenId} openId={openId} lastScanText={last ? scanSentence(last) : null} />}
        {tab === "scan" && <ScanTab />}
        {tab === "ideas" && <IdeaTab onOpen={open} />}
        {tab === "review" && <ReviewTab onOpen={open} />}
        {tab === "auto" && <AutoReleaseTab onOpen={open} />}
      </TabPanel>
      {openId && <CandidateDrawer key={openId} id={openId} role={user.role} onClose={() => setOpenId(null)} onOpen={setOpenId} />}
    </>
  );
}

const QUICK: ReadonlyArray<readonly [string, string | null, string | null]> = [
  ["All", null, null], ["Ready for a decision", null, "READY_FOR_DECISION"], ["In research", null, "IN_RESEARCH"],
  [SOURCE_LABEL["TELEGRAM"] ?? "Telegram", "TELEGRAM", null], [SOURCE_LABEL["INDEPENDENT"] ?? "Independent", "INDEPENDENT", null], [SOURCE_LABEL["ADMIN_IDEA"] ?? "Administrator's idea", "ADMIN_IDEA", null],
];

function CandidatesTab({ onOpen, openId, lastScanText }: { onOpen: (id: string) => void; openId: string | null; lastScanText: string | null }) {
  const [source, setSource] = useState<string | null>(null), [state, setState] = useState<string | null>(null), [page, setPage] = useState(1), [text, setText] = useState("");
  const q = useCandidates({ ...(source ? { source } : {}), ...(state ? { state } : {}), limit: CANDIDATE_PAGE_SIZE, offset: (page - 1) * CANDIDATE_PAGE_SIZE });
  const all = useMemo(() => q.data?.candidates ?? [], [q.data]), needle = text.trim().toLowerCase();
  const rows = useMemo(() => (needle ? all.filter((c) => `${c.underlying} ${c.setup ?? ""}`.toLowerCase().includes(needle)) : all), [all, needle]);
  const filter = (src: string | null, st: string | null) => { setSource(src); setState(st); setPage(1); };
  const count = (f: (c: (typeof all)[number]) => boolean) => (q.data ? String(all.filter(f).length) : null);
  return (
    <>
      <Metrics label="Candidates on this page">
        <Metric label="On this page" source="Candidate list (server)" value={q.data ? String(all.length) : null} sub={`page ${page}`} missingReason="Not loaded" />
        <Metric label="Ready for decision" source="Candidate list (server)" value={count((c) => c.state === "READY_FOR_DECISION")} missingReason="Not loaded" />
        <Metric label="Researching" source="Candidate list (server)" value={count((c) => c.state === "IN_RESEARCH")} missingReason="Not loaded" />
        <Metric label="From Telegram" source="Candidate list (server)" value={count((c) => c.source === "TELEGRAM")} missingReason="Not loaded" />
        <Metric label="Test data (fixture)" source="Candidate list (server)" value={count((c) => c.dataSource === "FIXTURE")} sub="synthetic data" missingReason="Not loaded" />
      </Metrics>
      <Panel title="Candidates" meta={<span className="ds-status">{lastScanText && <span className="ds-muted ds-small">{lastScanText}</span>}<Freshness at={iso(q.dataUpdatedAt)} staleAfterSec={300} /></span>} flush>
        <div className="opp-quick" role="group" aria-label="Quick views">
          {QUICK.map(([t, src, st]) => { const on = src === source && st === state; return <Button key={t} size="sm" variant={on ? "primary" : "ghost"} aria-pressed={on} onClick={() => { setText(""); filter(src, st); }}>{t}</Button>; })}
        </div>
        <form className="opp-toolbar" onSubmit={(e) => e.preventDefault()} aria-label="Candidate filters">
          <SelectField id="opp-f-source" label="Origin" value={source ?? ""} onChange={(e) => filter(e.target.value || null, state)} options={[{ value: "", label: "Both origins" }, ...CANDIDATE_SOURCES.map((s) => ({ value: s, label: SOURCE_LABEL[s] ?? s }))]} />
          <SelectField id="opp-f-state" label="Lifecycle state" value={state ?? ""} onChange={(e) => filter(source, e.target.value || null)} options={[{ value: "", label: "Any state" }, ...CANDIDATE_LIFECYCLE_STATES.map((s) => ({ value: s, label: label(s) }))]} />
          <TextField id="opp-f-text" label="Find in this page" value={text} onChange={(e) => setText(e.target.value)} placeholder="Instrument or setup" autoComplete="off" maxLength={40} hint={`Narrows the ${all.length} loaded rows only; it does not search the backend.`} />
          {(source || state || text) && <Button onClick={() => { setText(""); filter(null, null); }}>Clear filters</Button>}
        </form>
        <FeedAsync q={q} isEmpty={(d) => d.candidates.length === 0} empty={<EmptyState title={source || state ? "No candidates match these filters" : page > 1 ? "No candidates on this page" : "No candidates have been found yet"}>
          {source || state ? "Clear a filter to see more." : page > 1 ? "Go back a page." : "The scanner records candidates when a scan finds a setup, and Telegram candidates appear when a channel claim qualifies."}</EmptyState>}>{() => (
          <DataTable caption="Candidates" rows={rows} rowKey={(c) => c.id} onOpen={(c) => onOpen(c.id)} selected={openId}
            empty={<div className="ds-state" role="status"><span className="ds-state-title">No loaded row matches “{text}”.</span><span>Clear the text filter, or move to another page.</span></div>} columns={[
              { key: "inst", header: "Instrument", sort: (c) => c.underlying, render: (c) => <div className="opp-cell"><span className="ds-status"><SideTag side={c.side} /><span className="ds-strong">{instrumentLabel(c)}</span></span><span className="ds-muted ds-xsmall">{c.setup ? label(c.setup) : "setup not provided"}</span></div> },
              { key: "src", header: "Origin and data", render: (c) => <span className="ds-status"><SourceTag source={c.source} /><DataTag dataSource={c.dataSource} /></span> },
              { key: "lv", header: "Entry · stop · targets", render: (c) => <div className="opp-cell"><span className="ds-num">entry {entryText(c)}</span><span className="ds-muted ds-xsmall ds-num">stop {num(c.stopLoss)} · targets {targetsText(c.targets)}</span></div> },
              { key: "rank", header: "Rank (backend)", num: true, sort: (c) => c.rankScore, render: (c) => num(c.rankScore) },
              { key: "state", header: "State", sort: (c) => c.state, render: (c) => <StateTag state={c.state} /> },
              { key: "seen", header: "Found", sort: (c) => c.createdAt, render: (c) => <span className="ds-small">{formatIst(c.createdAt)}</span> },
            ]} />
        )}</FeedAsync>
        {q.data && (
          <nav aria-label="Candidate pages" className="opp-pager">
            <Button size="sm" disabled={page <= 1} onClick={() => setPage((p) => (p <= 2 ? 1 : p - 1))}>Previous</Button>
            <span className="ds-small" aria-live="polite">Page {page}</span>
            <Button size="sm" disabled={all.length < CANDIDATE_PAGE_SIZE} onClick={() => setPage((p) => p + 1)}>Next</Button>
          </nav>
        )}
      </Panel>
      <p className="ds-muted ds-small">Decision status and risk checks belong to a decision, not a candidate: open a candidate to see the decisions linked to it. Rows are ordered by the backend until you sort a column.</p>
    </>
  );
}
