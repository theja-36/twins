"use client";
/**
 * Audit trail (administrators, read-only): the newest rows of the append-only audit log, from the same `/admin/audit?limit=` read as the classic Audit Trail screen. Only the event type,
 * entity, actor, chain position and a hash prefix reach the browser; states and metadata stay on the server. Chain integrity is what the operator's verifier last wrote; this page never
 * claims a pass the verifier did not report. There is no export route, so no export is offered.
 */
import { useMemo, useState } from "react";
import { useAdminAudit } from "@/api/adminHooks";
import type { AuditRowT } from "@/api/adminTypes";
import { formatIst } from "@/lib/format";
import { Async, Badge, Button, Callout, DataTable, Drawer, EmptyState, Freshness, Grid, KeyValue, Metric, Metrics, Panel, SearchInput, SelectField, Toolbar } from "@/ds/components";

const LIMITS = [25, 50, 100, 200] as const;
const short = (id: string | null): string => (id ? `${id.slice(0, 8)}…` : "none");
const familyOf = (t: string): string => t.split(".")[0] ?? t;
const V_TEXT: Record<string, string> = { NOT_CONFIGURED: "No monitor status folder is configured for this installation (TWINS_STATUS_DIR). Chain integrity has not been checked from here.", NEVER_RUN: "The verifier has not written a result yet.", UNREADABLE: "The verifier's result file could not be read, so nothing is claimed.", PASS: "The last verification passed.", STALE: "The last verification passed, but more than a day ago.", FAIL: "The last verification FOUND AN INTEGRITY PROBLEM." };
type Verification = { state: string; checkedAt: string | null; lastPassAt: string | null; firstFailure: string | null; chains: Array<{ chain: string; rows: number; head: number }> };

/** What the operator's audit-chain verifier last wrote (read-only). A pass is shown only when the verifier itself reported it. */
function VerificationNote({ v }: { v: Verification | null }) {
  if (!v) return <Callout><div><strong>Integrity.</strong> Chain integrity is verified by the operator audit tool, and payloads stay on the server.</div></Callout>;
  return (
    <Callout tone={v.state === "PASS" ? "info" : v.state === "FAIL" ? "bad" : "warn"}>
      <div className="sy-stack-tight">
        <span className="sy-row"><strong>Integrity</strong><Badge tone={v.state === "PASS" ? "ok" : v.state === "FAIL" ? "bad" : "warn"}>{v.state.replace("_", " ")}</Badge></span>
        <span data-testid="audit-verification" data-state={v.state}>{V_TEXT[v.state] ?? v.state}{v.checkedAt ? ` Checked ${formatIst(v.checkedAt)}.` : ""}{v.firstFailure ? ` First problem: ${v.firstFailure}.` : ""}{v.state === "FAIL" && v.lastPassAt ? ` Last pass ${formatIst(v.lastPassAt)}.` : ""}
          {v.chains.length > 0 && <> Chains: {v.chains.map((c) => `${c.chain} ${c.rows} rows`).join(", ")}.</>} Verified by the operator audit tool, not by this page.</span>
      </div>
    </Callout>
  );
}

export function AuditTab() {
  const [limit, setLimit] = useState<number>(50), q = useAdminAudit(limit), rows = useMemo(() => q.data?.events ?? [], [q.data]);
  const [kind, setKind] = useState("all"), [text, setText] = useState(""), [open, setOpen] = useState<string | null>(null), needle = text.trim().toLowerCase();
  const families = useMemo(() => [...new Set(rows.map((r) => familyOf(r.eventType)))].sort(), [rows]);
  const byType = useMemo(() => { const m = new Map<string, number>(); for (const r of rows) m.set(r.eventType, (m.get(r.eventType) ?? 0) + 1); return [...m.entries()]; }, [rows]);
  const shown = rows.filter((r) => (kind === "all" || r.eventType.startsWith(`${kind}.`) || r.eventType === kind) && (!needle || `${r.eventType} ${r.entityType} ${r.actorType}`.toLowerCase().includes(needle)));
  const sel = rows.find((r) => r.id === open) ?? null, at = q.dataUpdatedAt ? new Date(q.dataUpdatedAt).toISOString() : null;
  return (
    <div className="sy-stack">
      <VerificationNote v={q.data?.verification ?? null} />
      <Metrics label="Audit events loaded">
        <Metric label="Events loaded" source="Audit log (server)" value={q.data ? String(rows.length) : null} sub={`newest ${limit}`} missingReason={q.isLoading ? "Loading" : "Not loaded"} />
        <Metric label="Event types" source="Audit log (server)" value={q.data ? String(byType.length) : null} sub="in the loaded rows" missingReason={q.isLoading ? "Loading" : "Not loaded"} />
        <Metric label="Newest event" source="Audit log (server)" value={rows[0] ? formatIst(rows[0].at) : null} missingReason={q.isLoading ? "Loading" : "No event loaded"} />
      </Metrics>
      <Grid main>
        <Panel title="Recent events" meta={<Freshness at={at} staleAfterSec={300} />} actions={<Button size="sm" onClick={() => void q.refetch()}>Refresh</Button>} flush>
          <div className="ds-panel-body">
            <Toolbar>
              <SelectField id="au-limit" label="Rows to show" value={limit} onChange={(e) => setLimit(Number(e.target.value))} options={LIMITS.map((n) => ({ value: String(n), label: `${n} newest` }))} />
              <SelectField id="au-kind" label="Event family" value={kind} onChange={(e) => setKind(e.target.value)} options={[{ value: "all", label: `All events${q.data ? ` (${rows.length})` : ""}` }, ...families.map((f) => ({ value: f, label: `${f} (${rows.filter((r) => r.eventType.startsWith(`${f}.`) || r.eventType === f).length})` }))]} />
              <SearchInput label="Search loaded events" value={text} onChange={(e) => setText(e.target.value)} />
            </Toolbar>
          </div>
          <Async q={q} isEmpty={(d) => d.events.length === 0} empty={<EmptyState title="The audit log has no rows." />}>{() => (
            <>
              <DataTable<AuditRowT> caption="Audit events" rows={shown} rowKey={(r) => r.id} onOpen={(r) => setOpen(r.id)} selected={open} empty={<EmptyState title="No loaded event matches." />} columns={[
                { key: "t", header: "Time", sort: (r) => r.at, render: (r) => <span className="ds-small">{formatIst(r.at)}</span>, width: "190px" },
                { key: "e", header: "Event", sort: (r) => r.eventType, render: (r) => <span className="ds-mono ds-strong">{r.eventType}</span> },
                { key: "n", header: "Entity", render: (r) => <span><Badge>{r.entityType}</Badge> <span className="ds-mono ds-xsmall ds-muted" title={r.entityId ?? ""}>{short(r.entityId)}</span></span> },
                { key: "a", header: "Actor", render: (r) => <span><Badge>{r.actorType}</Badge> <span className="ds-mono ds-xsmall ds-muted" title={r.actorId ?? ""}>{short(r.actorId)}</span></span> },
                { key: "c", header: "Chain #", num: true, sort: (r) => r.chainIndex, render: (r) => (r.chainIndex === null ? <span className="ds-muted">none</span> : r.chainIndex) },
                { key: "h", header: "Hash", render: (r) => (r.hashPrefix ? <span className="ds-mono ds-xsmall">{r.hashPrefix}</span> : <span className="ds-muted">none</span>) },
              ]} />
              <p className="ds-panel-body ds-small ds-muted">Showing the {rows.length} newest of the log; there is no paging, so older rows are not reachable here.</p>
            </>
          )}</Async>
        </Panel>
        <div className="ds-grid">
          <Panel title="Events by type">
            {byType.length === 0 ? <p className="ds-small ds-muted">Nothing loaded.</p> : <dl className="sy-types">{byType.map(([t, n]) => <div key={t} className="sy-types-row"><dt>{t}</dt><dd>{n}</dd></div>)}</dl>}
          </Panel>
          <Panel title="Not available" flush>
            <ul className="ds-list">{[["Search and filters on the server", "The route returns the newest rows only; there is no server search by actor, entity or type. The filters here work on the loaded rows."], ["Payloads, export, and verifying from this page", "States and metadata stay on the server, and there is no export route. The chain is verified by the operator's audit-verify tool (it reads every chained row, which this page's account cannot); its last result is shown above."]].map(([t, d]) => (
              <li key={t}><Badge tone="off">Unavailable</Badge><div className="ds-list-main"><div className="ds-list-title">{t}</div><div className="ds-list-sub">{d}</div></div></li>
            ))}</ul>
          </Panel>
        </div>
      </Grid>
      <Drawer open={!!sel} title={sel ? sel.eventType : ""} onClose={() => setOpen(null)}>
        {sel && <KeyValue rows={[["Time", formatIst(sel.at)], ["Event", <span key="e" className="ds-mono">{sel.eventType}</span>], ["Entity type", sel.entityType], ["Entity id", sel.entityId ? <span key="i" className="ds-mono">{sel.entityId}</span> : "none"], ["Actor type", sel.actorType], ["Actor id", sel.actorId ? <span key="a" className="ds-mono">{sel.actorId}</span> : "none"], ["Chain #", sel.chainIndex === null ? "none" : String(sel.chainIndex)], ["Hash prefix", sel.hashPrefix ? <span key="h" className="ds-mono">{sel.hashPrefix}</span> : "none"]]} />}
      </Drawer>
    </div>
  );
}
