"use client";
/**
 * Budget tab (D50: TWINS owns the AI budget): where the month stands, the AI switch (pause / resume), the budget settings (thresholds, hard limit, request ceilings), this month's override,
 * per-agent budget identities and the budget history. Every write is the classic request with the classic guards (a reason for pause and override, the policy version on every change);
 * only the platform owner changes anything. The database enforces every limit; this page only shows the server's figures.
 */
import { useState } from "react";
import { useAiAgentBudgets, useAiGateway, useAiHistory } from "@/api/aiHooks";
import type { AiOverviewT, AiPolicyT } from "@/api/aiTypes";
import { formatIst } from "@/lib/format";
import { Async, Badge, Button, DataTable, EmptyState, Grid, KeyValue, Metric, Metrics, Panel, TextField } from "@/ds/components";
import { AiErr, BudgetBadge, Check, Done, cents, money, monthName } from "./parts";

export function BudgetTab({ o, owner }: { o: AiOverviewT; owner: boolean }) {
  const s = o.spend, p = o.policy, b = o.budget;
  const [msg, setMsg] = useState<string | null>(null), policyGw = useAiGateway(); // the save outlives the form it re-creates (classic step 26)
  return (
    <>
      <Metrics label="AI spend at a glance">
        <Metric label="This month" source="AI overview (server)" value={money(s.monthCommittedUsd)} sub={`of ${money(b.hardLimitUsd)} · ${s.usedPct}%`} />
        <Metric label="Remaining" source="AI overview (server)" value={money(s.remainingUsd)} sub="this month" />
        <Metric label="Today" source="AI overview (server)" value={money(s.dayCommittedUsd)} sub={`budget ${money(p.dailyTargetUsd)}`} />
        <Metric label="This week" source="AI overview (server)" value={money(s.weekCommittedUsd)} sub={`budget ${money(p.weeklyTargetUsd)}`} />
        <Metric label="Requests" source="AI overview (server)" value={String(s.monthRuns)} sub={s.inFlight ? `${s.inFlight} running` : "this month"} />
      </Metrics>
      <Grid cols={2}>
        <Panel title="Budget" meta={<BudgetBadge state={b.state} />}>
          <div data-testid="ai-meters"><KeyValue rows={[
            ["Month", `${money(s.monthCommittedUsd)} of ${money(b.hardLimitUsd)}`], ["Week", `${money(s.weekCommittedUsd)} of ${money(p.weeklyTargetUsd)}`], ["Today", `${money(s.dayCommittedUsd)} of ${money(p.dailyTargetUsd)}`],
          ]} /></div>
          <p className="ds-small ds-mt-2" data-testid="ai-thresholds">Warning at {money(b.warnUsd)} ({p.warnPct}%) · critical at {money(b.criticalUsd)} ({p.criticalPct}%) · AI stops at {money(b.hardLimitUsd)}{b.overrideUsd !== null ? <> (includes a {money(b.overrideUsd)} override for this month)</> : null}</p>
          <p className="ds-muted ds-xsmall">Monthly budget {money(p.monthlyTotalUsd)} · resets on the 1st (UTC) · USD. TWINS checks it in the database before every AI request.</p>
          <details className="ds-mt-2"><summary className="ds-small">How spend is counted</summary><p className="ds-xsmall">{o.note} Actual this month {cents(s.monthActualUsd)}; estimated {cents(s.monthEstimatedUsd)}; uncertain {cents(s.monthUncertainUsd)}; reserved now {cents(s.reservedUsd)}.</p></details>
        </Panel>
        <AiSwitch p={p} owner={owner} />
      </Grid>
      <Panel title="Budget settings">
        {msg && <Done id="ai-policy-done">{msg}</Done>}
        <PolicyForm key={p.version} p={p} owner={owner} onSaved={setMsg} gw={policyGw} />
      </Panel>
      <Panel title="This month's override"><OverrideForm o={o} owner={owner} /></Panel>
      <AgentBudgets />
      <History />
    </>
  );
}

/** Pause or resume ALL paid AI (the platform owner). Deterministic checks keep working either way. */
function AiSwitch({ p, owner }: { p: AiPolicyT; owner: boolean }) {
  const gw = useAiGateway(), [reason, setReason] = useState(""), [msg, setMsg] = useState<string | null>(null);
  return (
    <Panel title="AI switch">
      <div className="ds-grid" data-testid="ai-switch">
        <p className="ds-small">{p.paused ? <><Badge tone="bad">Paused</Badge> since {p.pausedAt ? formatIst(p.pausedAt) : "—"}{p.pausedReason ? <> · {p.pausedReason}</> : null}</> : <><Badge tone="ok">On</Badge> AI requests are allowed within the budget.</>}</p>
        {msg && <Done id="ai-switch-done">{msg}</Done>}
        {gw.isError && <AiErr e={gw.error} />}
        {owner && (p.paused
          ? <div><Button variant="primary" disabled={gw.isPending} onClick={() => { setMsg(null); gw.mutate({ path: "pause", body: { version: p.version, paused: false } }, { onSuccess: () => setMsg("AI resumed.") }); }}>Resume AI</Button></div>
          : <form className="ds-toolbar" onSubmit={(e) => { e.preventDefault(); setMsg(null); gw.mutate({ path: "pause", body: { version: p.version, paused: true, reason: reason.trim() } }, { onSuccess: () => { setReason(""); setMsg("AI paused."); } }); }}>
              <TextField id="ai-pause-reason" label="Reason" value={reason} maxLength={300} onChange={(e) => setReason(e.target.value)} />
              <Button type="submit" variant="danger" disabled={gw.isPending || reason.trim().length < 3}>Pause AI</Button>
            </form>)}
        <p className="ds-muted ds-xsmall">Pausing stops every AI request at once, inside the database. Validation, risk, sizing, approval and paper trading are not affected.</p>
      </div>
    </Panel>
  );
}

const POLICY_FIELDS: ReadonlyArray<readonly [keyof AiPolicyT, string]> = [["monthlyTotalUsd", "Monthly budget (USD)"], ["warnPct", "Warning at (%)"], ["criticalPct", "Critical warning at (%)"], ["hardLimitPct", "Hard limit (% of budget)"], ["dailyTargetUsd", "Daily budget (USD)"], ["weeklyTargetUsd", "Weekly budget (USD)"],
  ["defaultRequestUsd", "Per request (USD)"], ["complexRequestUsd", "Per complex request (USD)"], ["maxInputTokens", "Max input tokens"], ["maxOutputTokens", "Max output tokens"], ["maxConcurrent", "Requests at once"]];
/** Re-created for each policy version (keyed), so it always starts from the server's values; the mutation and its message live in the parent. */
function PolicyForm({ p, owner, onSaved, gw }: { p: AiPolicyT; owner: boolean; onSaved: (m: string | null) => void; gw: ReturnType<typeof useAiGateway> }) {
  const [vals, setVals] = useState<Record<string, string>>(() => Object.fromEntries(POLICY_FIELDS.map(([k]) => [k, String(p[k])]))), [deny, setDeny] = useState(p.dataCollectionDeny), [zdr, setZdr] = useState(p.zeroDataRetention);
  return (
    <form className="ds-grid" data-testid="ai-policy-form" onSubmit={(e) => { e.preventDefault(); onSaved(null); gw.mutate({ path: "policy", body: { version: p.version, ...Object.fromEntries(POLICY_FIELDS.map(([k]) => [k, Number(vals[k])])), dataCollectionDeny: deny, zeroDataRetention: zdr } }, { onSuccess: () => onSaved("Budget saved.") }); }}>
      {!owner && <p className="ds-muted ds-small">Only the platform owner changes the budget.</p>}
      <div className="ds-grid ds-grid-3">{POLICY_FIELDS.map(([k, l]) => <TextField key={k} id={`pol-${k}`} label={l} value={vals[k] ?? ""} maxLength={9} inputMode="decimal" disabled={!owner} onChange={(e) => setVals({ ...vals, [k]: e.target.value })} />)}</div>
      <KeyValue rows={[["Reset period", "Calendar month (UTC)"], ["Currency", "USD"]]} />
      <Check id="pol-deny" label="Only providers that do not store prompts" checked={deny} disabled={!owner} onChange={setDeny} />
      <Check id="pol-zdr" label="Zero data retention only (fewer models)" checked={zdr} disabled={!owner} onChange={setZdr} />
      {gw.isError && <AiErr e={gw.error} />}
      {owner && <div><Button type="submit" variant="primary" disabled={gw.isPending}>Save budget</Button></div>}
      <p className="ds-muted ds-xsmall">Version {p.version} · changed {formatIst(p.updatedAt)}. TWINS never raises the budget or buys credits by itself.</p>
    </form>
  );
}

function OverrideForm({ o, owner }: { o: AiOverviewT; owner: boolean }) {
  const gw = useAiGateway(), p = o.policy, active = o.budget.overrideUsd !== null, [amt, setAmt] = useState(""), [reason, setReason] = useState(""), [msg, setMsg] = useState<string | null>(null);
  return (
    <div className="ds-grid" data-testid="ai-override">
      <p className="ds-small">{active ? <><Badge tone="warn">Override {money(o.budget.overrideUsd)}</Badge> for {monthName(o.budget.month)}{p.overrideReason ? <> · {p.overrideReason}</> : null}</> : <span className="ds-muted">No override this month.</span>}</p>
      {msg && <Done id="ai-override-done">{msg}</Done>}
      {gw.isError && <AiErr e={gw.error} />}
      {owner && <form className="ds-toolbar" onSubmit={(e) => { e.preventDefault(); setMsg(null); gw.mutate({ path: "override", body: { version: p.version, usd: Number(amt), reason: reason.trim() } }, { onSuccess: () => { setAmt(""); setReason(""); setMsg("Override set for this month."); } }); }}>
        <TextField id="ai-ovr-usd" label="Extra this month (USD)" value={amt} maxLength={9} inputMode="decimal" onChange={(e) => setAmt(e.target.value)} />
        <TextField id="ai-ovr-reason" label="Reason" value={reason} maxLength={300} onChange={(e) => setReason(e.target.value)} />
        <Button type="submit" disabled={gw.isPending || !(Number(amt) > 0) || reason.trim().length < 3}>Set override</Button>
        {active && <Button disabled={gw.isPending} onClick={() => { setMsg(null); gw.mutate({ path: "override", body: { version: p.version, clear: true } }, { onSuccess: () => setMsg("Override removed.") }); }}>Remove override</Button>}
      </form>}
      <p className="ds-muted ds-xsmall">An override raises only this month&rsquo;s hard limit and ends by itself on the 1st (UTC). It is recorded with your reason.</p>
    </div>
  );
}

type AgentBudget = { agent: string; label: string; enabled: boolean; monthlyBudgetUsd: number | null; monthCommittedUsd: number; runs: number };
function AgentRow({ a, owner, busy, onSave }: { a: AgentBudget; owner: boolean; busy: boolean; onSave: (b: Record<string, unknown>) => void }) {
  const [en, setEn] = useState(a.enabled), [cap, setCap] = useState(a.monthlyBudgetUsd === null ? "" : String(a.monthlyBudgetUsd));
  return (
    <li data-testid={`agent-budget-${a.agent}`}>
      <div className="ds-list-main"><div className="ds-list-title">{a.label}</div><div className="ds-list-sub">Spent {cents(a.monthCommittedUsd)} this month · {a.runs} requests</div></div>
      <form className="ds-toolbar" onSubmit={(e) => { e.preventDefault(); onSave({ agent: a.agent, enabled: en, monthlyBudgetUsd: cap.trim() === "" ? null : Number(cap) }); }}>
        <TextField id={`ab-${a.agent}`} label="Own monthly cap (USD, empty = none)" value={cap} maxLength={9} inputMode="decimal" disabled={!owner} onChange={(e) => setCap(e.target.value)} />
        <Check id={`ab-on-${a.agent}`} label="May use AI" checked={en} disabled={!owner} onChange={setEn} />
        {owner && <Button type="submit" size="sm" disabled={busy} aria-label={`Save ${a.label}`}>Save</Button>}
      </form>
    </li>
  );
}
function AgentBudgets() {
  const q = useAiAgentBudgets(), gw = useAiGateway(), [msg, setMsg] = useState<string | null>(null), owner = q.data?.canEdit === true;
  return (
    <Panel title="Agent budgets">
      <div className="ds-grid" data-testid="ai-agent-budgets">
        {msg && <Done id="ai-agent-budget-done">{msg}</Done>}
        {gw.isError && <AiErr e={gw.error} />}
        <Async q={q} isEmpty={(d) => d.agents.length === 0} empty={<EmptyState title="No agent budget is registered" />}>{(d) => (
          <ul className="ds-list" aria-label="Agent budgets">{d.agents.map((a) => <AgentRow key={`${a.agent}-${a.updatedAt}`} a={a} owner={owner} busy={gw.isPending} onSave={(body) => { setMsg(null); gw.mutate({ path: "agent-budgets", body }, { onSuccess: () => setMsg(`Saved ${a.label}.`) }); }} />)}</ul>
        )}</Async>
        <p className="ds-muted ds-xsmall">Each AI request names the agent or module that asked for it. A switched-off agent gets no AI; a cap is checked with the task&rsquo;s own allowance (set in routing) and the platform limits.</p>
      </div>
    </Panel>
  );
}

const HIST_LABEL: Record<string, string> = { monthly_total_usd: "budget", hard_limit_pct: "hard %", warn_pct: "warning %", critical_pct: "critical %", daily_target_usd: "daily", weekly_target_usd: "weekly", paused: "paused", override_usd: "override" };
function History() {
  const h = useAiHistory();
  return (
    <Panel title="Budget history">
      <Async q={h}>{(d) => (
        <div className="ds-grid" data-testid="ai-history">
          <Grid cols={2}>
            <DataTable caption="Spend by month" rows={d.months} rowKey={(m) => m.month} empty={<EmptyState title="No month recorded yet" />} columns={[
              { key: "m", header: "Month", render: (m) => monthName(m.month) },
              { key: "c", header: "Spent", num: true, render: (m) => cents(m.committedUsd) },
              { key: "a", header: "Actual", num: true, render: (m) => cents(m.actualUsd) },
              { key: "n", header: "Requests", num: true, render: (m) => m.runs },
            ]} />
            <DataTable caption="Budget changes" rows={d.versions} rowKey={(v) => String(v.version)} empty={<EmptyState title="No budget change recorded" />} columns={[
              { key: "v", header: "Version", render: (v) => v.version },
              { key: "t", header: "When", render: (v) => <span className="ds-xsmall">{formatIst(v.changedAt)}</span> },
              { key: "x", header: "Values", render: (v) => <span className="ds-xsmall">{Object.entries(HIST_LABEL).filter(([k]) => k in v.values && v.values[k] !== null).map(([k, l]) => `${l} ${String(v.values[k])}`).join(" · ")}</span> },
            ]} />
          </Grid>
          <p className="ds-muted ds-xsmall" data-testid="ai-history-note">{d.note}</p>
        </div>
      )}</Async>
    </Panel>
  );
}
