"use client";
/**
 * TRADER · Decisions (terminal). Two tabs in one area:
 *  - Waiting for you (/approvals) replaces the classic Approval Center (src/components/decisions/ApprovalCenterScreen.tsx): the PENDING queue from `useDecisionHistory({ state: "PENDING" })`,
 *    each row with approve / reject behind the same confirmation and the same request as the classic screen (./DecideActions.tsx), the validity of each decision and what approving does;
 *  - History (/decisions) replaces the classic Decision History (src/components/decisions/DecisionsScreen.tsx): the latest decisions (at most 200, newest first, no paging in the API),
 *    the state filter as the API's own `?state=` parameter, a text filter over the loaded rows only, a table and a timeline by day. Read-only.
 * Every decision opens its full record at /decisions/[id] (the classic detail page, kept), where the paper order (market, limit or stop entry) is requested.
 * Paper only: approval records a decision and never places a broker order or requests a paper order.
 */
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useMemo, useState, type ReactNode } from "react";
import { RefreshCw } from "lucide-react";
import type { PublicUser } from "@twins/api-contracts";
import { DECISION_HISTORY_LIMIT, useDecisionHistory } from "@/api/strategyHooks";
import type { DecisionRowT } from "@/api/strategyTypes";
import { WORKFLOW_STATES } from "@/lib/workflowStates";
import { formatIst } from "@/lib/format";
import { canView, findScreen } from "@/nav/registry";
import { Async, Badge, Button, Callout, DataTable, Drawer, EmptyState, Freshness, Grid, KeyValue, Metric, Metrics, PageHeader, Panel, SearchInput, SelectField, TabPanel, Tabs, Toolbar } from "@/ds/components";
import { DecideActions } from "./DecideActions";
import { HUMAN, StateBadge, Validity, VerdictBadge, mayOpen, mayOpenDetail, words } from "./shared";

export const PATHS = ["/approvals", "/decisions"];
type Tab = "waiting" | "history";
const TAB_FOR: Record<string, Tab> = { "/approvals": "waiting", "/decisions": "history" };
const PATH_FOR: Record<Tab, string> = { waiting: "/approvals", history: "/decisions" };
const at = (ms: number) => (ms ? new Date(ms).toISOString() : null);

/** What approving does and does not do, as stated by the approval contract (classic wording). */
const MEANING: ReadonlyArray<[string, string]> = [
  ["Re-checks the risk controls", "at the moment you act, on the server"],
  ["Records your decision", "in the audit ledger, with the time"],
  ["Places no broker order", "live trading is disabled"],
  ["Requests no paper order", "that is a separate step on the decision"],
  ["Rejecting needs a reason", "kept with the record"],
];
const STEPS: ReadonlyArray<[string, string, string]> = [
  ["Research", "done", "evidence, not a decision"], ["Eligibility verdict", "done", "the engine's outcome, not an approval"], ["Your approval", "current", "only a human approves"],
  ["Paper order", "to do", "requested separately"], ["Position and outcome", "to do", "simulated"],
];

export function ApprovalsArea({ user, path }: { user: PublicUser; path: string }) {
  const router = useRouter();
  const tabs = useMemo(() => (["waiting", "history"] as Tab[]).filter((t) => { const s = findScreen(PATH_FOR[t]); return !!s && canView(user.role, s); }), [user.role]);
  // the tab follows the path; a click shows the new tab at once and replaces the URL (the server then renders the same area for the new path)
  const [picked, setPicked] = useState<{ from: string; tab: Tab } | null>(null);
  const wanted = picked && picked.from === path ? picked.tab : TAB_FOR[path] ?? "waiting";
  const tab = tabs.includes(wanted) ? wanted : tabs[0];
  const pending = useDecisionHistory({ state: "PENDING" });
  const change = (t: Tab) => { setPicked({ from: path, tab: t }); router.replace(PATH_FOR[t]); };
  return (
    <>
      <PageHeader title="Decisions" subtitle="Decisions waiting for you, and every decision on your account and how it ended. Each one is sized for your own paper account."
        meta={<span className="ds-status"><Badge tone="info">Paper trading only</Badge></span>}
        actions={<Button onClick={() => void pending.refetch()}><RefreshCw size={14} aria-hidden />Refresh</Button>} />
      {!tab ? <EmptyState title="Not available to your role">Decisions are private to a trading account.</EmptyState> : <>
        <Tabs label="Decisions sections" value={tab} onChange={change} tabs={tabs.map((t) => (t === "waiting" ? { id: t, label: "Waiting for you", count: pending.data ? pending.data.decisions.length : null } : { id: t, label: "History" }))} />
        <TabPanel id={tab}>
          {tab === "waiting" ? <WaitingTab user={user} /> : <HistoryTab user={user} />}
        </TabPanel>
      </>}
    </>
  );
}

/* ── Waiting for you (classic Approval Center) ───────────────────────────────────── */
function WaitingTab({ user }: { user: PublicUser }) {
  const q = useDecisionHistory({ state: "PENDING" }), rows = q.data?.decisions ?? [], [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);
  const next = rows.length ? rows.reduce((a, d) => (d.validUntil < a ? d.validUntil : a), rows[0]?.validUntil ?? "") : null;
  const detail = mayOpenDetail(user.role, "/decisions"), cand = mayOpenDetail(user.role, "/opportunities"), history = mayOpen(user.role, "/decisions");
  return (
    <div className="ds-grid">
      <Metrics label="Approval queue">
        <Metric label="Awaiting your decision" source="Decision queue (server, state PENDING)" value={q.data ? String(rows.length) : null} missingReason={q.isLoading ? "Loading" : "Queue not loaded"} />
        <Metric label="Next to expire" source="Decision validity (server)" value={q.data ? (next ? formatIst(next) : "Nothing waiting") : null} sub={next ? "decide before then" : undefined} missingReason={q.isLoading ? "Loading" : "Queue not loaded"} />
        <Metric label="What approval does" source="Approval contract" value="Records your decision" sub="no broker order, no paper order" />
      </Metrics>
      {note && <p role={note.ok ? "status" : "alert"} className="ds-small" data-testid="center-note"><strong>{note.ok ? "Done. " : "Not done. "}</strong>{note.text}</p>}
      <Grid main>
        <Panel title="Awaiting your decision" meta={<Freshness at={at(q.dataUpdatedAt)} staleAfterSec={120} />} flush>
          <Async q={q} isEmpty={(d) => d.decisions.length === 0} empty={<EmptyState title="Nothing is waiting for your decision.">New decisions appear here when a signal sent to you passes the risk checks.</EmptyState>}>{(d) => (
            <DataTable<DecisionRowT> caption="Decisions awaiting approval" rows={d.decisions} rowKey={(x) => x.id} columns={[
              { key: "h", header: "Decision", render: (x) => <>{detail ? <Link href={`/decisions/${x.id}`} className="ds-strong">{formatIst(x.createdAt)}</Link> : <span className="ds-strong">{formatIst(x.createdAt)}</span>}<div className="ds-small ds-muted">{x.explanation.headline}</div></>, sort: (x) => x.createdAt },
              { key: "s", header: "State", render: (x) => <StateBadge state={x.workflowState} /> },
              { key: "o", header: "Verdict", render: (x) => <VerdictBadge outcome={x.outcome} /> },
              { key: "u", header: "Valid until", render: (x) => <Validity until={x.validUntil} />, sort: (x) => x.validUntil },
              { key: "a", header: "Action", render: (x) => <DecideActions d={x} onResult={setNote} compact /> },
              ...(cand ? [{ key: "k", header: "Candidate", render: (x: DecisionRowT) => <Link href={`/opportunities/${x.candidateId}`}>Open candidate</Link> }] : []),
            ]} />)}</Async>
        </Panel>
        <div className="ds-grid">
          <Panel title="What approving does">
            <ul className="ds-list">{MEANING.map(([t, d]) => <li key={t}><div className="ds-list-main"><div className="ds-list-title">{t}</div><div className="ds-list-sub">{d}</div></div></li>)}</ul>
            <Callout>Approving records your decision after the risk controls are re-checked, and never places a broker order or requests a paper order.</Callout>
          </Panel>
          <Panel title="Where approval sits">
            <ol className="ds-list" aria-label="Where approval sits">{STEPS.map(([n, s, d]) => <li key={n}><div className="ds-list-main"><div className="ds-list-title">{n}</div><div className="ds-list-sub">{d}</div></div><span className="ds-list-aside"><Badge tone={s === "current" ? "info" : s === "done" ? "ok" : "off"}>{s}</Badge></span></li>)}</ol>
          </Panel>
          {history && <p className="ds-small ds-muted">Every past decision, including approved and rejected ones, is under History.</p>}
        </div>
      </Grid>
    </div>
  );
}

/* ── History (classic Decision History) ──────────────────────────────────────────── */
function HistoryTab({ user }: { user: PublicUser }) {
  const router = useRouter(), path = usePathname(), params = useSearchParams();
  const state = WORKFLOW_STATES.find((s) => s === params.get("state")), [text, setText] = useState(""), [view, setView] = useState<"table" | "timeline">("table"), [open, setOpen] = useState<string | null>(null);
  const q = useDecisionHistory(state ? { state } : {});
  const all = useMemo(() => q.data?.decisions ?? [], [q.data]), needle = text.trim().toLowerCase();
  const rows = useMemo(() => (needle ? all.filter((d) => `${d.outcome} ${d.explanation.headline}`.toLowerCase().includes(needle)) : all), [all, needle]);
  const setState = (v: string): void => { const n = new URLSearchParams(params.toString()); if (v) n.set("state", v); else n.delete("state"); const s = n.toString(); router.replace(s ? `${path}?${s}` : path); };
  const detail = mayOpenDetail(user.role, "/decisions"), cand = mayOpenDetail(user.role, "/opportunities"), insights = mayOpen(user.role, "/insights");
  const sel = all.find((d) => d.id === open) ?? null;
  const link = (d: DecisionRowT, children: ReactNode) => (detail ? <Link href={`/decisions/${d.id}`} className="ds-strong">{children}</Link> : <span className="ds-strong">{children}</span>);
  return (
    <div className="ds-grid">
      <Callout>Read-only: nothing here approves, rejects, cancels or places anything. A QUALIFIED outcome is an eligibility verdict, not an approval. Paper only.</Callout>
      <Metrics label="Loaded decisions by state">
        {WORKFLOW_STATES.map((w) => <Metric key={w} label={HUMAN[w] ?? words(w)} source="Decision history (loaded rows, server)" value={q.data ? String(all.filter((d) => d.workflowState === w).length) : null} sub={words(w).toLowerCase()} missingReason={q.isLoading ? "Loading" : "Not loaded"} />)}
      </Metrics>
      <Panel title="Your decisions" meta={<span className="ds-status">{q.data ? `${rows.length} shown` : null}<Freshness at={at(q.dataUpdatedAt)} staleAfterSec={300} /></span>}
        actions={<Tabs label="Decision views" value={view} onChange={setView} tabs={[{ id: "table", label: "Table" }, { id: "timeline", label: "Timeline by day" }]} />}>
        <div className="ds-grid">
          <form onSubmit={(e) => e.preventDefault()} aria-label="Decision filters">
            <Toolbar>
              <SelectField id="d-state" label="Workflow state" value={state ?? ""} onChange={(e) => setState(e.target.value)} options={[{ value: "", label: "Any state" }, ...WORKFLOW_STATES.map((s) => ({ value: s, label: words(s) }))]} />
              <div className="ds-field"><span className="ds-label">Find in loaded rows</span><SearchInput label="Outcome or headline" value={text} onChange={(e) => setText(e.target.value)} maxLength={40} autoComplete="off" /></div>
              {(state || text) && <Button onClick={() => { setText(""); router.replace(path); }}>Clear filters</Button>}
            </Toolbar>
            <p className="ds-hint ds-mt-2">The text narrows the {all.length} loaded rows only; it does not search the backend.</p>
          </form>
          <p className="ds-small ds-muted">Showing the latest decisions, up to {DECISION_HISTORY_LIMIT}, newest first. The API has no paging, so older decisions are not reachable here.{all.length >= DECISION_HISTORY_LIMIT && <strong> The limit of {DECISION_HISTORY_LIMIT} was reached, so older decisions exist that are not shown.</strong>}</p>
          <TabPanel id={view}>
            <Async q={q} isEmpty={(d) => d.decisions.length === 0} empty={<EmptyState title={state ? "No decisions in this state" : "No decisions yet"}>{state ? "Clear the filter to see more." : "No decisions have been recorded for you yet."}</EmptyState>}>{() => (
              rows.length === 0 ? <p className="ds-muted" role="status">No loaded row matches “{text}”. Clear the text filter.</p>
                : view === "table" ? (
                  <DataTable<DecisionRowT> caption="Decisions" rows={rows} rowKey={(d) => d.id} onOpen={(d) => setOpen(d.id)} selected={open} columns={[
                    { key: "c", header: "Created", render: (d) => link(d, formatIst(d.createdAt)), sort: (d) => d.createdAt },
                    { key: "s", header: "Workflow state", render: (d) => <StateBadge state={d.workflowState} />, sort: (d) => d.workflowState },
                    { key: "o", header: "Outcome", render: (d) => <VerdictBadge outcome={d.outcome} />, sort: (d) => d.outcome },
                    { key: "h", header: "Headline", render: (d) => <span className="ds-small">{d.explanation.headline}</span> },
                    { key: "u", header: "Valid until", render: (d) => <span className="ds-small ds-num">{formatIst(d.validUntil)}</span>, sort: (d) => d.validUntil },
                    { key: "i", header: "Invalidated", render: (d) => (d.invalidated ? <span title={`Invalidated ${formatIst(d.invalidated.at)}`}><Badge tone="warn">{words(d.invalidated.reasonCode)}</Badge></span> : <span className="ds-muted">no</span>) },
                  ]} />
                ) : <Timeline rows={rows.slice(0, 40)} link={link} more={rows.length > 40} />
            )}</Async>
          </TabPanel>
        </div>
      </Panel>
      <p className="ds-small ds-muted">Post-trade outcomes are not shown here: the link between a decision and its recorded outcome is not verified yet.{insights && <> Strategy performance lives in <Link href="/insights">Learning Insights</Link>.</>}</p>
      <Drawer open={!!sel} title={sel ? `Decision of ${formatIst(sel.createdAt)}` : ""} onClose={() => setOpen(null)}
        footer={sel ? <>{cand && <Link className="ds-btn" href={`/opportunities/${sel.candidateId}`}>Open candidate</Link>}{detail && <Link className="ds-btn ds-btn-primary" href={`/decisions/${sel.id}`}>Open full decision</Link>}</> : undefined}>
        {sel && <>
          <KeyValue rows={[["Your decision", <span key="s" className="ds-status"><StateBadge state={sel.workflowState} />{HUMAN[sel.workflowState]}</span>], ["Engine verdict", <VerdictBadge key="o" outcome={sel.outcome} />],
            ["Headline", sel.explanation.headline], ["Created", formatIst(sel.createdAt)], ["Valid from", formatIst(sel.validFrom)], ["Valid until", formatIst(sel.validUntil)],
            ["Invalidated", sel.invalidated ? `${words(sel.invalidated.reasonCode)} · ${formatIst(sel.invalidated.at)}` : "no"],
            ["Supersedes", sel.supersedesId ? (detail ? <Link key="sp" href={`/decisions/${sel.supersedesId}`}>An earlier decision</Link> : "An earlier decision") : "none"]]} />
          <Callout>Evidence, the size and the stop check, linked paper orders and the full timeline are on the full decision. A paper order (market, limit or stop entry) is requested there after approval.</Callout>
        </>}
      </Drawer>
    </div>
  );
}

function Timeline({ rows, link, more }: { rows: DecisionRowT[]; link: (d: DecisionRowT, c: ReactNode) => ReactNode; more: boolean }) {
  const days = useMemo(() => {
    const m = new Map<string, DecisionRowT[]>();
    for (const d of rows) { const t = formatIst(d.createdAt), day = t.includes(", ") ? t.slice(0, t.indexOf(", ")) : t; m.set(day, [...(m.get(day) ?? []), d]); }
    return [...m.entries()];
  }, [rows]);
  return (
    <div className="ds-grid" aria-label="Decisions by day" role="group">
      {days.map(([day, list]) => (
        <section key={day} aria-label={day}>
          <h3 className="ds-small ds-strong">{day}</h3>
          <ul className="ds-list">{list.map((d) => (
            <li key={d.id}><div className="ds-list-main"><div className="ds-list-title">{link(d, d.explanation.headline)}</div>
              <div className="ds-list-sub ds-status">Engine verdict <VerdictBadge outcome={d.outcome} /> Your decision <StateBadge state={d.workflowState} />{d.invalidated && <Badge tone="warn">invalidated: {words(d.invalidated.reasonCode)}</Badge>}</div></div>
              <span className="ds-list-aside ds-num">{(() => { const t = formatIst(d.createdAt); return t.includes(", ") ? t.slice(t.indexOf(", ") + 2) : t; })()}</span></li>
          ))}</ul>
        </section>
      ))}
      {more && <p className="ds-hint">The timeline shows the newest 40; every loaded row is in the table.</p>}
    </div>
  );
}
