"use client";
/**
 * Research packages (ADMIN only; replaces src/components/research/ResearchExplorer.tsx + AgentRegistry.tsx). Source, state and paging are SERVER-side (the candidate API's own parameters, kept in
 * the URL exactly as the classic screen keeps them). The list carries no research result, so no assessment is shown and no package is requested per row: a package is read only when the
 * candidate's research workspace (/research/{id}) is opened. Evidence only: nothing here can approve, reject or execute.
 */
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useMemo, useState } from "react";
import { CANDIDATE_LIFECYCLE_STATES, CANDIDATE_PAGE_SIZE, CANDIDATE_SOURCES, type CandidateView } from "@twins/api-contracts";
import { useCandidates } from "@/api/hooks";
import { useAgentRegistry } from "@/api/researchHooks";
import { feedDeniedNote } from "@/lib/marketFeed";
import { formatDecimal, formatIst } from "@/lib/format";
import { SOURCE_LABEL, instrumentLabel, label } from "@/components/desk/parts";
import { upperWords } from "@/components/insights/shared";
import { Async, Badge, Button, Callout, DataTable, Drawer, EmptyState, ErrorState, Freshness, KeyValue, Loading, Panel, SearchInput, Tabs, Toolbar, type Tone } from "@/ds/components";
import { at } from "./parts";

const BASE = "/research";
const QV = [{ id: "all", label: "All", src: null, st: null }, { id: "ready", label: "Ready for a decision", src: null, st: "READY_FOR_DECISION" }, { id: "research", label: "In research", src: null, st: "IN_RESEARCH" },
  { id: "tg", label: SOURCE_LABEL["TELEGRAM"] ?? "Telegram", src: "TELEGRAM", st: null }, { id: "ind", label: SOURCE_LABEL["INDEPENDENT"] ?? "Independent", src: "INDEPENDENT", st: null }] as const;
type QvId = (typeof QV)[number]["id"] | "custom";
const pageOf = (v: string | null): number => { const n = /^\d{1,4}$/.test(v ?? "") ? Number(v) : 1; return n >= 1 ? n : 1; };
const STATE_TONE: Record<string, Tone> = { READY_FOR_DECISION: "ok", IN_RESEARCH: "warn", EXPIRED: "off", REJECTED: "bad", SUPERSEDED: "off" };
const stateBadge = (s: string) => <Badge tone={STATE_TONE[s] ?? "info"}>{label(s)}</Badge>;
const num = (v: number | null) => (v === null ? "—" : String(v));

export function PackagesTab() {
  const router = useRouter(), params = useSearchParams();
  const source = CANDIDATE_SOURCES.find((s) => s === params.get("source")), state = CANDIDATE_LIFECYCLE_STATES.find((s) => s === params.get("state")), page = pageOf(params.get("page"));
  const [text, setText] = useState(""), [open, setOpen] = useState<string | null>(null);
  const go = (n: URLSearchParams) => { const s = n.toString(); router.replace(s ? `${BASE}?${s}` : BASE); };
  const set = (k: string, v: string | null): void => { const n = new URLSearchParams(params.toString()); if (v) n.set(k, v); else n.delete(k); if (k !== "page") n.delete("page"); go(n); };
  const q = useCandidates({ ...(source ? { source } : {}), ...(state ? { state } : {}), limit: CANDIDATE_PAGE_SIZE, offset: (page - 1) * CANDIDATE_PAGE_SIZE });
  const all = useMemo(() => q.data?.candidates ?? [], [q.data]), needle = text.trim().toLowerCase();
  const rows = useMemo(() => (needle ? all.filter((c) => `${c.underlying} ${c.setup ?? ""}`.toLowerCase().includes(needle)) : all), [all, needle]);
  const qv: QvId = QV.find((x) => (x.src ?? null) === (source ?? null) && (x.st ?? null) === (state ?? null))?.id ?? "custom";
  const cur = all.find((c) => c.id === open) ?? null, denied = feedDeniedNote(q.error), filtered = !!(source || state);
  return (
    <div className="rs-stack">
      <Callout>Evidence only. A research assessment is not a decision and cannot approve, reject or execute anything. Assessments are not shown in this list: the candidate API does not return them, so each package is read when you open the candidate. The search narrows the {all.length} loaded rows only; it does not search the backend.</Callout>
      <Panel title="Candidates" meta={<Freshness at={at(q.dataUpdatedAt)} staleAfterSec={300} />} actions={
        <Tabs<QvId> label="Quick views" value={qv} onChange={(v) => { const x = QV.find((z) => z.id === v); const n = new URLSearchParams(); if (x?.src) n.set("source", x.src); if (x?.st) n.set("state", x.st); go(n); }}
          tabs={QV.map((x) => ({ id: x.id, label: x.label, ...(x.id === "all" && q.data && !filtered ? { count: all.length } : {}) }))} />}>
        <Toolbar>
          <SearchInput label="Instrument or setup" value={text} maxLength={40} onChange={(e) => setText(e.target.value)} />
          <select className="ds-select" aria-label="Origin" value={source ?? ""} onChange={(e) => set("source", e.target.value || null)}><option value="">Both origins</option>{CANDIDATE_SOURCES.map((s) => <option key={s} value={s}>{SOURCE_LABEL[s]}</option>)}</select>
          <select className="ds-select" aria-label="Lifecycle state" value={state ?? ""} onChange={(e) => set("state", e.target.value || null)}><option value="">Any state</option>{CANDIDATE_LIFECYCLE_STATES.map((s) => <option key={s} value={s}>{label(s)}</option>)}</select>
          {(filtered || text) && <Button size="sm" onClick={() => { setText(""); router.replace(BASE); }}>Clear filters</Button>}
        </Toolbar>
        {denied && q.error ? <Callout tone="warn">{denied}</Callout> : (
          <Async q={q} isEmpty={(d) => d.candidates.length === 0} empty={<EmptyState title={filtered ? "No candidates match these filters" : "No candidates yet"}>{filtered ? "Clear a filter to see more." : "No candidates have been found yet, so there is nothing to research."}</EmptyState>}>{() => (
            <DataTable<CandidateView> caption="Research candidates" rows={rows} rowKey={(c) => c.id} onOpen={(c) => setOpen(c.id)} selected={open}
              empty={<EmptyState title={`No loaded row matches “${text}”`}>Clear the text filter, or move to another page.</EmptyState>} columns={[
                { key: "c", header: "Candidate", render: (c) => <span className="ds-strong">{instrumentLabel(c)}</span>, sort: (c) => c.underlying },
                { key: "s", header: "Origin", render: (c) => <Badge>{SOURCE_LABEL[c.source] ?? c.source}</Badge>, sort: (c) => c.source },
                { key: "st", header: "Lifecycle state", render: (c) => stateBadge(c.state), sort: (c) => c.state },
                { key: "a", header: "Research attempts", num: true, render: (c) => c.researchAttempts, sort: (c) => c.researchAttempts },
                { key: "d", header: "Data", render: (c) => (c.dataSource === "FIXTURE" ? <Badge tone="warn">Test data</Badge> : <Badge>{c.dataSource}</Badge>) },
                { key: "t", header: "Found", render: (c) => <span className="ds-num">{formatIst(c.createdAt)}</span>, sort: (c) => c.createdAt },
                { key: "o", header: "Workspace", render: (c) => <Link href={`/research/${c.id}`} onClick={(e) => e.stopPropagation()} aria-label={`Open research workspace for ${instrumentLabel(c)}`}>Open</Link> },
              ]} />)}</Async>
        )}
        <nav aria-label="Candidate pages" className="ds-toolbar">
          <Button size="sm" disabled={page <= 1} onClick={() => set("page", page <= 2 ? null : String(page - 1))}>Previous</Button>
          <span className="ds-small" aria-live="polite">Page {page}</span>
          <Button size="sm" disabled={all.length < CANDIDATE_PAGE_SIZE} onClick={() => set("page", String(page + 1))}>Next</Button>
        </nav>
      </Panel>
      <AgentRegistryPanel />
      <Drawer open={!!cur} title={cur ? `${instrumentLabel(cur)} · candidate review` : ""} onClose={() => setOpen(null)} footer={cur ? <Link className="ds-btn ds-btn-primary" href={`/research/${cur.id}`}>Open research workspace</Link> : null}>
        {cur && <div className="rs-stack">
          <div className="rs-row">{stateBadge(cur.state)}<Badge>{SOURCE_LABEL[cur.source] ?? cur.source}</Badge><span className="ds-muted ds-small">found {formatIst(cur.createdAt)}</span></div>
          <Panel title="Candidate overview"><KeyValue rows={[["Underlying", `${cur.underlying} – ${cur.side}${cur.optionType ? ` ${cur.optionType}` : ""}`], ["Exchange", cur.exchange], ["Origin", SOURCE_LABEL[cur.source] ?? cur.source], ["Setup", cur.setup ? label(cur.setup) : "not provided"], ["Contract", cur.strike !== null && cur.optionType ? `${cur.strike} ${cur.optionType}` : "no contract chosen"], ["Expiry", cur.expiry ?? "—"], ["Data", cur.dataSource]]} /></Panel>
          <Panel title="Entry, target and stop loss" meta="Levels as recorded"><KeyValue rows={[["Side", cur.side], ["Entry", cur.entryLow === null && cur.entryHigh === null ? "—" : cur.entryHigh !== null && cur.entryHigh !== cur.entryLow ? `${num(cur.entryLow)} to ${num(cur.entryHigh)}` : num(cur.entryLow)], ["Stop loss", num(cur.stopLoss)], ["Targets", cur.targets.length ? cur.targets.join(" · ") : "—"]]} /></Panel>
          <Panel title="Research status"><KeyValue rows={[["Lifecycle", label(cur.state)], ["Attempts", String(cur.researchAttempts)], ["Expires", formatIst(cur.expiresAt)], ["Rank (backend)", cur.rankScore === null ? "not provided" : String(cur.rankScore)]]} />
            <p className="ds-muted ds-small ds-mt-2">The package itself (verdicts, contradictions, evidence) is read when you open the workspace.</p></Panel>
        </div>}
      </Drawer>
    </div>
  );
}

const list = (v: readonly string[]): string => (v.length ? v.join(", ") : "none");
/** The research agent registry: contract metadata only, read-only. Nothing here can change an agent, a weight, a dependency or a permission. */
function AgentRegistryPanel() {
  const q = useAgentRegistry(), d = q.data;
  return (
    <Panel title="Research agents" meta={<Freshness at={at(q.dataUpdatedAt)} staleAfterSec={3600} />}>
      {q.isLoading ? <Loading /> : q.error ? <ErrorState title="The agent registry could not be loaded" detail={(q.error as { message?: string }).message} onRetry={() => void q.refetch()} /> : !d || d.agents.length === 0 ? <EmptyState title="The registry lists no agents" /> : (
        <div className="rs-stack">
          <Callout><strong>Read-only.</strong> {d.note} This page cannot change any agent, weight, dependency or permission.</Callout>
          <p className="ds-muted ds-small">{d.agents.length} agents cover {d.roles.length} research roles{d.extraSpecialists.length ? `, plus extra specialist${d.extraSpecialists.length > 1 ? "s" : ""}: ${d.extraSpecialists.join(", ")}` : ""}. “Required” means a missing result halts the package; “can block” means the agent may return a blocking verdict.</p>
          <DataTable caption="Research agents" rows={d.agents} rowKey={(a) => a.agentId} columns={[
            { key: "a", header: "Agent", render: (a) => <><div className="ds-strong">{a.name}</div><div className="ds-muted ds-mono ds-xsmall">{a.agentId} · v{a.version}</div></>, sort: (a) => a.name },
            { key: "r", header: "Role", render: (a) => (a.role ? upperWords(a.role) : "—") },
            { key: "q", header: "Required", render: (a) => (a.required ? "Required" : "Optional") },
            { key: "b", header: "Can block", render: (a) => (a.canBlock ? "Yes" : "No") },
            { key: "ad", header: "Advisory only", render: (a) => (a.advisoryOnly ? "Yes" : "No") },
            { key: "w", header: "Weight", num: true, render: (a) => formatDecimal(a.weight) },
            { key: "t", header: "Timeout (ms)", num: true, render: (a) => formatDecimal(a.timeoutMs) },
            { key: "dp", header: "Depends on", render: (a) => <span className="ds-small rs-wrap">{list([...a.dependsOn, ...a.softDependsOn.map((s) => `${s} (soft)`)])}</span> },
            { key: "ri", header: "Required inputs", render: (a) => <span className="ds-small rs-wrap">{list(a.requiredInputs)}</span> },
            { key: "oi", header: "Optional inputs", render: (a) => <span className="ds-small rs-wrap">{list(a.optionalInputs)}</span> },
          ]} />
          <DataTable caption="Research roles" rows={d.roles} rowKey={(r) => r.role} columns={[
            { key: "r", header: "Role", render: (r) => <span className="ds-strong">{upperWords(r.role)}</span> }, { key: "n", header: "Specification name", render: (r) => r.name },
            { key: "k", header: "Kind", render: (r) => upperWords(r.kind) }, { key: "c", header: "Components", render: (r) => <span className="ds-small rs-wrap">{list(r.components)}</span> },
          ]} />
        </div>
      )}
    </Panel>
  );
}
