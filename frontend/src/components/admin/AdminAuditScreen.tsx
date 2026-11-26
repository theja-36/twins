"use client";
import { FilterTabs, RSection, RefSplit, RefToolbar, SearchBox } from "@/ui/reference";
import { useState } from "react";
import { useAdminAudit } from "@/api/adminHooks";
import type { AuditRowT } from "@/api/adminTypes";
import { deriveState } from "@/state/dataState";
import { formatIst } from "@/lib/format";
import { AvailabilityBadge } from "@/ui/badges";
import { Banner, Button, PageHead, Stat } from "@/ui/primitives";
import { DataTable } from "@/ui/table";
import { DataRegion } from "@/ui/state";
import { KeyFigures, Timeline, byDay, timeOf } from "@/ui/workstation";
import { LoadedAt } from "@/components/desk/parts";
import { Explain } from "@/ui/primitives";

const LIMITS = [25, 50, 100, 200] as const;
const short = (id: string | null): string => (id ? `${id.slice(0, 8)}…` : "none");

/**
 * Audit Trail (administrators, read-only): the newest rows of the append-only audit log, newest first. Only the event type, the entity, the actor, the chain position and a hash prefix are shown; the before/after
 * states and metadata are never sent to the browser. The chain itself is verified by the operator's audit tool, not here, and the screen says so.
 */
const V_TEXT: Record<string, string> = { NOT_CONFIGURED: "No monitor status folder is configured for this installation (TWINS_STATUS_DIR). Chain integrity has not been checked from here.", NEVER_RUN: "The verifier has not written a result yet.", UNREADABLE: "The verifier's result file could not be read, so nothing is claimed.", PASS: "The last verification passed.", STALE: "The last verification passed, but more than a day ago.", FAIL: "The last verification FOUND AN INTEGRITY PROBLEM." };
/** What the operator's audit-chain verifier last wrote (read-only). A pass is shown only when the verifier itself reported it. */
function Verification({ v }: { v: { state: string; checkedAt: string | null; lastPassAt: string | null; firstFailure: string | null; chains: Array<{ chain: string; rows: number; head: number }> } | null }) {
  if (!v) return <Banner tone="info" label="INTEGRITY">Chain integrity is verified by the operator audit tool, and payloads stay on the server.</Banner>;
  const tone = v.state === "PASS" ? "info" : "warn";
  return (
    <Banner tone={tone} label={`INTEGRITY: ${v.state.replace("_", " ")}`}>
      <span data-testid="audit-verification" data-state={v.state}>{V_TEXT[v.state] ?? v.state}{v.checkedAt ? ` Checked ${formatIst(v.checkedAt)}.` : ""}{v.firstFailure ? ` First problem: ${v.firstFailure}.` : ""}{v.state === "FAIL" && v.lastPassAt ? ` Last pass ${formatIst(v.lastPassAt)}.` : ""}
        {v.chains.length > 0 && <> Chains: {v.chains.map((c) => `${c.chain} ${c.rows} rows`).join(", ")}.</>} Verified by the operator audit tool, not by this page.</span>
    </Banner>
  );
}

export function AdminAuditScreen() {
  const [limit, setLimit] = useState<number>(50), q = useAdminAudit(limit), rows = q.data?.events ?? [];
  const state = deriveState({ loading: q.isLoading, error: q.error, hasData: !!q.data, empty: q.data !== undefined && rows.length === 0, privateRoute: false });
  const [kind, setKind] = useState("all"), [text, setText] = useState(""), needle = text.trim().toLowerCase(), types = [...new Set(rows.map((r) => r.eventType.split(".")[0] ?? r.eventType))].slice(0, 6);
  const shown = rows.filter((r) => (kind === "all" || r.eventType.startsWith(`${kind}.`) || r.eventType === kind) && (!needle || `${r.eventType} ${r.entityType} ${r.actorType}`.toLowerCase().includes(needle)));
  const cols = [
    { key: "t", header: "Time", render: (r: AuditRowT) => formatIst(r.at) },
    { key: "e", header: "Event", render: (r: AuditRowT) => <b>{r.eventType}</b> },
    { key: "n", header: "Entity", render: (r: AuditRowT) => <><span className="src">{r.entityType}</span> <span className="mono xs muted" title={r.entityId ?? ""}>{short(r.entityId)}</span></> },
    { key: "a", header: "Actor", render: (r: AuditRowT) => <><span className="src">{r.actorType}</span> <span className="mono xs muted" title={r.actorId ?? ""}>{short(r.actorId)}</span></> },
    { key: "c", header: "Chain #", align: "right" as const, render: (r: AuditRowT) => (r.chainIndex === null ? <span className="muted">none</span> : <span className="num">{r.chainIndex}</span>) },
    { key: "h", header: "Hash", render: (r: AuditRowT) => (r.hashPrefix ? <span className="mono xs">{r.hashPrefix}</span> : <span className="muted">none</span>) },
  ];
  return (
    <>
      <PageHead eyebrow="Admin" title="Audit Trail" art="audit-ledger" subtitle="The newest rows of the append-only audit log." status={<span className="badge b-neutral" title="Administration console: no private trader data">Admin console</span>}><p>The platform's append-only audit log, newest first. Read-only: no row can be changed or removed here or anywhere else.</p></PageHead>
      <RefToolbar label="Audit filters" tabs={<FilterTabs label="Event families" value={kind} onChange={setKind} items={[{ id: "all", label: "All events", count: q.data ? rows.length : null }, ...types.map((t) => ({ id: t, label: t, count: rows.filter((r) => r.eventType.startsWith(`${t}.`) || r.eventType === t).length, icon: "audit" }))]} />}>
        <SearchBox id="au-q" label="Search loaded events" placeholder="Search events…" value={text} onChange={setText} />
      </RefToolbar>
      <div className="grid">
        <Verification v={q.data?.verification ?? null} />
        <KeyFigures label="Audit events loaded">
          <Stat icon="clock" tone="grey" label="Events loaded" value={q.data ? <span className="num">{rows.length}</span> : <span className="muted">—</span>} sub={`newest ${limit}`} />
          <Stat icon="clock" tone="grey" label="Event types" value={q.data ? <span className="num">{new Set(rows.map((r) => r.eventType)).size}</span> : <span className="muted">—</span>} sub="in the loaded rows" />
          <Stat icon="clock" tone="grey" label="Newest event" value={rows[0] ? <span className="fig-s">{formatIst(rows[0].at)}</span> : <span className="muted">—</span>} />
        </KeyFigures>
        <RefSplit sideKind="Audit summary" sideLabel="Events by type" side={<>
          <RSection n={3} icon="bars" className="page-block" id="au-t" title="Events by type">
            {rows.length === 0 ? <p className="small muted m-0">Nothing loaded.</p> : <dl className="kv small">{[...new Set(rows.map((r) => r.eventType))].map((t) => <div key={t} className="contents"><dt className="mono">{t}</dt><dd className="num">{rows.filter((r) => r.eventType === t).length}</dd></div>)}</dl>}
          </RSection>
          <RSection n={4} icon="lock" className="page-block" folded id="au-n" title="Not available">
          <ul className="plain rows-gap">
            {[["Search and filters", "The route returns the newest rows only; there is no search by actor, entity or type."], ["Payloads, and verifying from this page", "States and metadata stay on the server. The chain is verified by the operator's audit-verify tool (it reads every chained row, which this page's account cannot); its last result is shown above."]].map(([t, d]) => (
              <li key={t} className="cluster base"><AvailabilityBadge kind="UNAVAILABLE" /> <b>{t}</b> <span className="small muted">{d}</span></li>
            ))}
          </ul>
        </RSection>
        </>}>
          <RSection n={1} icon="history" className="page-block" id="au-tl" title="Timeline">
            {rows.length === 0 ? <p className="small muted m-0" role="status">{q.isLoading ? "Loading…" : "No events."}</p> : <Timeline label="Audit events by day" groups={byDay(rows.slice(0, 30), (r) => formatIst(r.at)).map((g) => ({ day: g.day, items: g.rows.map((r) => ({ key: r.id, time: timeOf(formatIst(r.at)).replace(" IST", ""), title: <span className="mono">{r.eventType}</span>, meta: <><span><span className="src">{r.entityType}</span> {short(r.entityId)}</span><span>by <span className="src">{r.actorType}</span></span>{r.chainIndex !== null && <span>chain #{r.chainIndex}</span>}</> })) }))} />}
            {rows.length > 30 && <p className="xs muted m-0 mt-2">The timeline shows the newest 30; every loaded event is in the table below.</p>}
          </RSection>
        <RSection n={2} icon="list" className="page-block" id="au-h" title="Recent events" aside={<span className="inline-row"><LoadedAt updatedAt={q.dataUpdatedAt} /><Button onClick={() => void q.refetch()}>Refresh</Button></span>}>
          <div className="field mw-220 mb-3.5">
            <label htmlFor="au-limit">Rows to show</label>
            <select id="au-limit" className="input" value={limit} onChange={(e) => setLimit(Number(e.target.value))}>{LIMITS.map((n) => <option key={n} value={n}>{n} newest</option>)}</select>
          </div>
          <DataRegion state={state} what="the audit trail" deniedNote="Only an administrator may view the audit trail." emptyHint="The audit log has no rows." onRetry={() => void q.refetch()}>
            {shown.length === 0 ? <p className="small muted m-0" role="status">No loaded event matches.</p> : <DataTable<AuditRowT> wide caption="Audit events" columns={cols} rows={shown} rowKey={(r) => r.id} />}
            <Explain className="small muted">Showing the {rows.length} newest of the log; there is no paging, so older rows are not reachable here.</Explain>
          </DataRegion>
        </RSection>
        </RefSplit>
      </div>
    </>
  );
}
