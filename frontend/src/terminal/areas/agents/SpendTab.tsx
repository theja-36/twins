"use client";
/**
 * Spend & monitoring tab: AI usage analytics (actual kept apart from estimated), the request history, checking estimated costs with OpenRouter (the classic AI reconcile), and the
 * operations relay's uncertain AI / Apify reservations with the ONE evidenced reconciliation write (body exactly ReconcileBody in src/bff/schemas.ops.ts, typed RECONCILE confirmation).
 */
import { useMemo, useRef, useState } from "react";
import { AI_CODE, useAiAnalytics, useAiGateway, useAiRequests } from "@/api/aiHooks";
import type { AiOverviewT } from "@/api/aiTypes";
import { RECONCILE_REFUSAL, useOpsBudgets, useOpsReconciliations, useOpsReservations, useReconcile } from "@/api/opsHooks";
import type { UncertainItemT } from "@/api/opsTypes";
import type { ApiError } from "@/state/dataState";
import { formatIst } from "@/lib/format";
import { Async, Badge, Button, Callout, DataTable, Drawer, EmptyState, Freshness, Grid, KeyValue, Metric, Metrics, Panel, SelectField, TextField } from "@/ds/components";
import { AiErr, Chips, Done, cents, say, usd } from "./parts";

export function SpendTab({ o, agents }: { o: AiOverviewT; agents: Record<string, string> }) {
  return <><Usage agents={agents} /><Estimated o={o} /><Reservations /><Ledger /><Requests agents={agents} /></>;
}

function Usage({ agents }: { agents: Record<string, string> }) {
  const [range, setRange] = useState<"7" | "30" | "90">("30"), [model, setModel] = useState(""), [task, setTask] = useState("");
  const since = useMemo(() => new Date(Date.now() - Number(range) * 86_400_000).toISOString(), [range]), a = useAiAnalytics({ since, model, task });
  return (
    <Panel title="Usage" actions={<Chips label="Period" value={range} onChange={setRange} options={[["7", "7 days"], ["30", "30 days"], ["90", "90 days"]]} />}>
      <div className="ds-toolbar">
        <SelectField id="ai-an-model" label="Model" value={model} onChange={(e) => setModel(e.target.value)} options={[{ value: "", label: "All models" }, ...(a.data?.byModel ?? []).map((m) => ({ value: m.key, label: m.key }))]} />
        <SelectField id="ai-an-task" label="Task" value={task} onChange={(e) => setTask(e.target.value)} options={[{ value: "", label: "All tasks" }, ...Object.entries(agents).map(([t, l]) => ({ value: t, label: l }))]} />
      </div>
      <Async q={a}>{(d) => { const t = d.totals; return (
        <div className="ds-grid ds-mt-2">
          <Metrics label="Usage figures">
            <Metric label="Actual cost" source="AI analytics (OpenRouter-reported)" value={cents(t.actualUsd)} sub={t.estimatedUsd > 0 ? `+ ${cents(t.estimatedUsd)} estimated` : "reported by OpenRouter"} />
            <Metric label="Requests" source="AI analytics" value={String(t.requests)} sub={`${t.successful} ok · ${t.failed} failed · ${t.budgetBlocked} blocked`} />
            <Metric label="Tokens in" source="AI analytics" value={t.inputTokens.toLocaleString("en-IN")} sub={`${t.outputTokens.toLocaleString("en-IN")} out · ${t.cachedTokens.toLocaleString("en-IN")} cached`} />
            <Metric label="Mean latency" source="AI analytics" value={t.meanLatencyMs === null ? null : `${t.meanLatencyMs} ms`} missingReason="No request in this period" />
            <Metric label="Fallback · escalation" source="AI analytics" value={`${t.fallbacks} · ${t.escalations}`} sub={`${t.fallbackRate ?? 0}% · ${t.escalationRate ?? 0}%`} />
          </Metrics>
          {d.daily.length > 0 && <svg role="img" aria-label="Daily AI cost" viewBox={`0 0 ${d.daily.length * 10} 100`} preserveAspectRatio="none" width="100%" height="64" data-testid="ai-daily-chart"><g transform="translate(0,100) scale(1,-1)" fill="currentColor">{d.daily.map((x, i) => <rect key={x.day} x={i * 10 + 1} y={0} width={8} height={x.barPct ?? 0}><title>{`${x.day}: ${cents(x.actualUsd)} actual, ${x.requests} requests`}</title></rect>)}</g></svg>}
          <Grid cols={3}>
            <DataTable caption="Cost per model" rows={d.byModel} rowKey={(r) => r.key} empty={<EmptyState title="No model used" />} columns={[{ key: "m", header: "Model", render: (r) => <span className="ds-xsmall">{r.key}</span> }, { key: "c", header: "Actual", num: true, render: (r) => cents(r.actualUsd) }, { key: "e", header: "Estimated", num: true, render: (r) => cents(r.estimatedUsd) }, { key: "s", header: "Success", num: true, render: (r) => (r.successRate === null ? "—" : `${r.successRate}%`) }]} />
            <DataTable caption="Cost per agent" rows={d.byAgent} rowKey={(r) => r.key} empty={<EmptyState title="No agent used AI" />} columns={[{ key: "a", header: "Agent", render: (r) => r.agent ?? say(r.key) }, { key: "c", header: "Actual", num: true, render: (r) => cents(r.actualUsd) }, { key: "n", header: "Requests", num: true, render: (r) => r.requests }]} />
            <DataTable caption="Cost per task" rows={d.byTask} rowKey={(r) => r.key} empty={<EmptyState title="No task used AI" />} columns={[{ key: "a", header: "Task", render: (r) => r.agent ?? say(r.key) }, { key: "c", header: "Actual", num: true, render: (r) => cents(r.actualUsd) }, { key: "n", header: "Requests", num: true, render: (r) => r.requests }]} />
          </Grid>
          <p className="ds-muted ds-xsmall">{d.note}</p>
        </div>); }}</Async>
    </Panel>
  );
}

function Estimated({ o }: { o: AiOverviewT }) {
  const gw = useAiGateway(), [msg, setMsg] = useState<string | null>(null);
  return (
    <Panel title="Estimated costs">
      <div className="ds-grid" data-testid="ai-reconcile">
        <p className="ds-small">Estimated this month: <strong className="ds-num">{cents(o.spend.monthEstimatedUsd)}</strong>. When OpenRouter did not report a cost with the answer, TWINS counts an estimate; checking replaces it with OpenRouter&rsquo;s actual figure.</p>
        {msg && <Done id="ai-reconcile-done">{msg}</Done>}
        {gw.isError && <AiErr e={gw.error} />}
        <div><Button disabled={gw.isPending || o.gateway.state !== "READY"} onClick={() => { setMsg(null); gw.mutate({ path: "reconcile", body: {} }, { onSuccess: (r) => setMsg(r.checked ? `Checked ${r.checked}: ${r.reconciled ?? 0} updated to actual${r.pending ? `, ${r.pending} not available yet` : ""}${r.failed ? `, ${r.failed} failed` : ""}.` : "Nothing to check: every cost is already actual.") }); }}>Check with OpenRouter</Button></div>
      </div>
    </Panel>
  );
}

const atStake = (i: UncertainItemT): number => (i.category === "AI_UNCERTAIN_COST" ? (i.uncertainUsd ?? 0) : i.reservedUsd);
const kindName = (k: string) => (k === "NEWS" ? "Apify" : "AI");
function Reservations() {
  const b = useOpsBudgets(), q = useOpsReservations(), [open, setOpen] = useState<UncertainItemT | null>(null);
  return (
    <>
      <Panel title="AI & Apify usage (operations)" meta={b.data ? <Freshness at={b.data.asOf} staleAfterSec={300} /> : null} flush>
        <Async q={b}>{(d) => { const ai = d.ai.data ?? null; return (
          <div className="ds-grid">
            <KeyValue rows={[["AI committed (platform, month)", usd(ai?.["platformMonthUsd"], 4)], ["AI actual (provider-reported)", usd(ai?.["platformActualMonthUsd"], 4)], ["AI estimated (never shown as actual)", usd(ai?.["platformEstimatedMonthUsd"], 4)], ["AI uncertain (worst case kept)", usd(ai?.["platformUncertainMonthUsd"], 4)], ["AI still reserved", usd(ai?.["platformReservedMonthUsd"], 4)], ["Apify actual (month)", usd(d.news.data?.actualUsd, 4)], ["Apify reserved (month)", usd(d.news.data?.reservedUsd, 4)]]} />
            {d.uncertainSummary.state === "UNAVAILABLE" ? <Callout tone="warn">The uncertain-spend summary could not be read.</Callout> :
              <DataTable caption="Uncertain and reconciled spend" rowKey={(r) => `${r.kind}-${r.category}`} rows={d.uncertainSummary.data ?? []} empty={<EmptyState title="No uncertain or reconciled spend" />} columns={[
                { key: "k", header: "Kind", render: (r) => <strong>{kindName(r.kind)}</strong> }, { key: "c", header: "Category", render: (r) => <Badge tone={r.category === "AI_RECONCILED" ? "ok" : "warn"}>{say(r.category)}</Badge> },
                { key: "n", header: "Items", num: true, render: (r) => r.n }, { key: "t", header: "Amount", num: true, render: (r) => usd(r.totalUsd, 4) }, { key: "o", header: "Oldest", render: (r) => (r.oldestAt ? formatIst(r.oldestAt) : "—") },
              ]} />}
            <ul className="ds-small">{Object.entries(d.classes).map(([k, v]) => <li key={k}><strong>{k}</strong>: {v}</li>)}</ul>
          </div>); }}</Async>
      </Panel>
      <Panel title="Uncertain reservations" meta={q.data ? <Freshness at={q.data.asOf} staleAfterSec={300} /> : null} flush>
        <Callout>Each item stays counted at its worst case until an administrator records provider evidence. An Apify run with a recorded provider run id is never re-sent and never released as &lsquo;not started&rsquo;.</Callout>
        <Async q={q} isEmpty={(d) => d.items.length === 0} empty={<EmptyState title="Nothing is uncertain">Every AI and Apify reservation is settled or released.</EmptyState>}>{(d) => (
          <DataTable caption="Uncertain AI and Apify reservations" rowKey={(r) => `${r.kind}-${r.runId}`} rows={d.items} columns={[
            { key: "k", header: "Kind", render: (r) => <><strong>{kindName(r.kind)}</strong><div className="ds-muted ds-xsmall">{say(r.category)}</div></> },
            { key: "a", header: "Created", render: (r) => formatIst(r.createdAt), sort: (r) => r.createdAt },
            { key: "s", header: "At stake", num: true, render: (r) => usd(atStake(r), 4), sort: (r) => atStake(r) },
            { key: "o", header: "Owner", render: (r) => <span className="ds-mono ds-xsmall">{r.ownerRef}</span> },
            { key: "e", header: "Evidence on record", render: (r) => <span className="ds-xsmall">{r.kind === "AI" ? `${r.provider ?? "?"}/${r.model ?? "?"} · ${r.attempts.map((x) => `${x.outcome ?? "?"}${x.code ? `:${x.code}` : ""}`).join(", ") || "no attempt"}` : `${r.sourceId ?? "?"} · provider run ${r.externalRunRecorded ? "recorded" : "not recorded"} · run ${r.runStatus ?? "?"}`}</span> },
            { key: "x", header: "", render: (r) => <Button size="sm" onClick={() => setOpen(r)} aria-label={`Reconcile ${r.runId}`}>Reconcile…</Button> },
          ]} />)}</Async>
      </Panel>
      {open && <ReconcileDrawer key={`${open.kind}-${open.runId}`} item={open} onClose={() => setOpen(null)} />}
    </>
  );
}

type Decision = "SETTLE_ACTUAL" | "RELEASE_NOT_STARTED" | "CONFIRM_NOT_BILLED" | "ESCALATE";
type EvidenceKind = "PROVIDER_USAGE_REPORT" | "PROVIDER_INVOICE" | "PROVIDER_RUN_USAGE" | "PROVIDER_CONFIRMED_NOT_STARTED" | "PROVIDER_CONFIRMED_NOT_BILLED" | "NONE";
const DECISIONS: Record<string, Decision[]> = { AI_UNCERTAIN_COST: ["SETTLE_ACTUAL", "CONFIRM_NOT_BILLED", "ESCALATE"], AI_UNSETTLED: ["SETTLE_ACTUAL", "RELEASE_NOT_STARTED", "ESCALATE"], NEWS_START_UNCERTAIN: ["SETTLE_ACTUAL", "RELEASE_NOT_STARTED", "ESCALATE"], NEWS_RUN_UNSETTLED: ["SETTLE_ACTUAL", "ESCALATE"] };
const EVIDENCE: Record<Decision, EvidenceKind[]> = { SETTLE_ACTUAL: ["PROVIDER_USAGE_REPORT", "PROVIDER_INVOICE", "PROVIDER_RUN_USAGE"], RELEASE_NOT_STARTED: ["PROVIDER_CONFIRMED_NOT_STARTED", "PROVIDER_CONFIRMED_NOT_BILLED"], CONFIRM_NOT_BILLED: ["PROVIDER_CONFIRMED_NOT_BILLED"], ESCALATE: ["NONE", "PROVIDER_USAGE_REPORT", "PROVIDER_INVOICE", "PROVIDER_RUN_USAGE"] };
const DECISION_TEXT: Record<Decision, string> = { SETTLE_ACTUAL: "Settle on the provider-reported cost", RELEASE_NOT_STARTED: "Release: the provider confirms it never started / was never billed", CONFIRM_NOT_BILLED: "Confirm the uncertain attempt was not billed", ESCALATE: "Escalate (record the case, change nothing)" };
/** A fresh idempotency key per decision attempt (the same key is re-sent on a retry, so a retried request is recorded once). */
const newKey = (): string => { const b = new Uint8Array(16); crypto.getRandomValues(b); return `ops-${[...b].map((x) => x.toString(16).padStart(2, "0")).join("")}`; };
const firstEvidence = (d: Decision): EvidenceKind => EVIDENCE[d][0] ?? "NONE";

/** The evidenced reconciliation, exactly as the classic Operations Centre dialog: provider evidence, a reason and a typed RECONCILE; the database door re-checks every rule. */
function ReconcileDrawer({ item, onClose }: { item: UncertainItemT; onClose: () => void }) {
  const choices = DECISIONS[item.category] ?? ["ESCALATE"];
  const [decision, setDecision] = useState<Decision>(choices[choices.length - 1] ?? "ESCALATE");
  const [evidenceKind, setEvidenceKind] = useState<EvidenceKind>(firstEvidence(decision));
  const [evidenceRef, setEvidenceRef] = useState(""), [reason, setReason] = useState(""), [amount, setAmount] = useState(""), [typed, setTyped] = useState("");
  const key = useRef(newKey()), m = useReconcile();
  const pick = (d: Decision) => { setDecision(d); setEvidenceKind(firstEvidence(d)); key.current = newKey(); };
  const amt = Number(amount), stake = atStake(item);
  const problems = [
    decision === "SETTLE_ACTUAL" && !(amount !== "" && Number.isFinite(amt) && amt >= 0 && amt <= stake) ? `Enter the provider-reported amount (0 to ${usd(stake, 4)}).` : null,
    evidenceKind !== "NONE" && !/^[A-Za-z0-9_.:/#-]{4,120}$/.test(evidenceRef) ? "Enter the evidence reference (4-120 characters: letters, digits, . : / # _ -)." : null,
    reason.trim().length < 10 ? "Give a reason of at least 10 characters." : null,
    typed !== "RECONCILE" ? "Type RECONCILE to confirm." : null,
  ].filter((x): x is string => x !== null);
  const err = m.error as ApiError | null, code = err?.reasons?.[0] ?? err?.code;
  const submit = () => { if (problems.length || m.isPending) return; m.mutate({ kind: item.kind, runId: item.runId, decision, ...(decision === "SETTLE_ACTUAL" ? { amountUsd: amt } : {}), evidenceKind, evidenceRef: evidenceKind === "NONE" ? "none" : evidenceRef, reason: reason.trim(), idempotencyKey: key.current, confirm: "RECONCILE" }); };
  return (
    <Drawer open title={`Reconcile ${kindName(item.kind)} reservation`} onClose={onClose}
      footer={m.isSuccess ? <Button onClick={onClose}>Close</Button> : <div className="ds-toolbar"><Button onClick={onClose} disabled={m.isPending}>Cancel</Button><Button variant="primary" onClick={submit} disabled={problems.length > 0 || m.isPending} aria-describedby="ai-rec-problems">{m.isPending ? "Recording…" : "Record decision"}</Button></div>}>
      {m.isSuccess ? <p role="status"><strong>{m.data.result === "RECORDED" ? "Recorded." : "Already recorded (same request)."}</strong> The decision is in the append-only ledger and the audit trail.</p> : (
        <div className="ds-grid">
          <p className="ds-small">Run <span className="ds-mono ds-xsmall">{item.runId}</span> · owner <span className="ds-mono ds-xsmall">{item.ownerRef}</span> · {say(item.category)} · at stake <strong>{usd(stake, 4)}</strong>{item.externalRunRecorded ? " · a provider run id was recorded" : ""}.</p>
          <fieldset className="ds-grid"><legend className="ds-label">Decision</legend>{choices.map((c) => <label key={c} className="ds-small ds-status"><input type="radio" name="ai-rec-decision" checked={decision === c} onChange={() => pick(c)} />{DECISION_TEXT[c]}</label>)}</fieldset>
          <SelectField id="ai-rec-kind" label="Evidence kind" value={evidenceKind} onChange={(e) => setEvidenceKind(e.target.value as EvidenceKind)} options={EVIDENCE[decision].map((k) => ({ value: k, label: say(k) }))} />
          {evidenceKind !== "NONE" && <TextField id="ai-rec-ref" label="Evidence reference (provider run id, invoice number, usage report reference)" value={evidenceRef} onChange={(e) => setEvidenceRef(e.target.value)} maxLength={120} autoComplete="off" spellCheck={false} />}
          {decision === "SETTLE_ACTUAL" && <TextField id="ai-rec-amt" label={`Provider-reported amount (USD), at most ${usd(stake, 4)}`} inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} />}
          <div className="ds-field"><label className="ds-label" htmlFor="ai-rec-reason">Reason (10-500 characters; stored in the ledger, never in the audit trail)</label><textarea id="ai-rec-reason" className="ds-textarea" value={reason} onChange={(e) => setReason(e.target.value)} maxLength={500} rows={3} /></div>
          <TextField id="ai-rec-typed" label="Type RECONCILE to confirm" value={typed} onChange={(e) => setTyped(e.target.value)} autoComplete="off" />
          <ul id="ai-rec-problems" className="ds-muted ds-xsmall">{problems.map((p) => <li key={p}>{p}</li>)}</ul>
          {m.isError && <div role="alert"><Callout tone="bad"><div><strong>Not recorded.</strong> {RECONCILE_REFUSAL[code ?? ""] ?? "The request could not be completed; nothing was changed."}</div></Callout></div>}
        </div>
      )}
    </Drawer>
  );
}

function Ledger() {
  const r = useOpsReconciliations();
  return (
    <Panel title="Reconciliation ledger" meta={r.data ? <Freshness at={r.data.asOf} staleAfterSec={300} /> : null} flush>
      <Async q={r} isEmpty={(d) => d.items.length === 0} empty={<EmptyState title="No reconciliation decision has been recorded" />}>{(d) => (
        <DataTable caption="Reconciliation decisions (append-only)" rowKey={(x) => x.id} rows={d.items} columns={[
          { key: "t", header: "When", render: (x) => formatIst(x.createdAt), sort: (x) => x.createdAt },
          { key: "k", header: "Kind", render: (x) => <><strong>{kindName(x.kind)}</strong><div className="ds-muted ds-xsmall">{say(x.category)}</div></> },
          { key: "d", header: "Decision", render: (x) => <Badge>{say(x.decision)}</Badge> },
          { key: "a", header: "Amount", num: true, render: (x) => (x.amountUsd === null ? "—" : usd(x.amountUsd, 4)) },
          { key: "e", header: "Evidence", render: (x) => <span className="ds-xsmall">{say(x.evidenceKind)} · <span className="ds-mono">{x.evidenceRef}</span></span> },
          { key: "r", header: "Reason", render: (x) => <span className="ds-xsmall">{x.reason}</span> },
        ]} />)}</Async>
    </Panel>
  );
}

function Requests({ agents }: { agents: Record<string, string> }) {
  const [failures, setFailures] = useState(false), rq = useAiRequests(failures);
  return (
    <Panel title="Recent AI requests" actions={<Chips label="Which requests" value={failures ? "err" : "all"} onChange={(v) => setFailures(v === "err")} options={[["all", "All"], ["err", "Errors"]]} />} flush>
      <Async q={rq} isEmpty={(d) => d.requests.length === 0} empty={<EmptyState title={failures ? "No errors." : "No request yet."} />}>{(d) => (
        <DataTable caption="Recent AI requests" rows={d.requests} rowKey={(r) => `${r.runId ?? r.occurredAt}${r.model}${r.routeRole}${r.attempt}${r.outcome}`} columns={[
          { key: "t", header: "When", render: (r) => <span className="ds-xsmall">{formatIst(r.occurredAt)}</span>, sort: (r) => r.occurredAt },
          { key: "a", header: "Task", render: (r) => <>{agents[r.task] ?? say(r.task)}{r.agent && <span className="ds-muted ds-xsmall"> · {r.agent}</span>}</> },
          { key: "m", header: "Model", render: (r) => <span className="ds-xsmall">{r.actualModel ?? r.model}{r.routeRole !== "PRIMARY" && <> <Badge>{say(r.routeRole)}</Badge></>}</span> },
          { key: "o", header: "Result", render: (r) => r.outcome === "OK" ? <Badge tone="ok">OK</Badge> : <span title={AI_CODE[r.failureClass ?? ""] ?? ""}><Badge tone={r.outcome === "BUDGET_BLOCKED" ? "warn" : "bad"}>{say(r.failureClass ?? r.outcome)}</Badge></span> },
          { key: "c", header: "Cost", num: true, render: (r) => (r.providerCostUsd !== null ? cents(r.providerCostUsd) : r.costUsd > 0 ? `${cents(r.costUsd)} est.` : "—") },
          { key: "l", header: "Time", num: true, render: (r) => `${r.latencyMs} ms` },
        ]} />)}</Async>
    </Panel>
  );
}
