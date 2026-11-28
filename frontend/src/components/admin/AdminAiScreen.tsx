"use client";
import { RSection } from "@/ui/reference";
import Link from "next/link";
import { useMemo, useState } from "react";
import { AI_CODE, aiError, useAdminAi, useAiAgentBudgets, useAiAgentRun, useAiAnalytics, useAiGateway, useAiHealth, useAiHistory, useAiModels, useAiOverview, useAiRecommendations, useAiRequests, useAiRoutes } from "@/api/aiHooks";
import type { AiModelT, AiOverviewT, AiPolicyT, AiRouteT } from "@/api/aiTypes";
import { deriveState } from "@/state/dataState";
import { formatIst } from "@/lib/format";
import { Banner, Button, Explain, Field, PageHead, Stat } from "@/ui/primitives";
import { KeyFigures, Meter } from "@/ui/workstation";
import { DataTable } from "@/ui/table";
import { DataRegion } from "@/ui/state";
import { LoadedAt } from "@/components/desk/parts";
import { price, usd } from "@/components/integrations/AiWorkspace";

/**
 * D49 + D50: the AI control centre. OpenRouter supplies the models; TWINS decides how much is spent, which models are used, which agents may use them and when AI requests must stop. This page shows
 * at a glance whether OpenRouter is connected, where the month's budget stands and how the models behave, and lets the platform owner set the budget (thresholds, hard limit, override, per-agent
 * budgets), pause AI, approve models and route the agents. Every figure comes from the server (nothing is calculated here); every limit is enforced in the database; no key is ever shown.
 */
const TABS = [["overview", "Overview"], ["budget", "Budget"], ["models", "Models"], ["routing", "Routing"], ["spending", "Spending"], ["monitoring", "Monitoring"]] as const;
type Tab = (typeof TABS)[number][0];
const GW_TEXT: Record<string, [string, string]> = { READY: ["Connected", "b-ok"], NOT_CONNECTED: ["Not connected", "b-neutral"], NO_CREDENTIAL: ["No key", "b-warn"], NOT_TESTED: ["Test needed", "b-warn"], AUTH_FAILED: ["Key refused", "b-alert"], DISABLED: ["Switched off", "b-warn"], AMBIGUOUS: ["Two connections", "b-alert"] };
const BUDGET_TEXT: Record<string, [string, string]> = { OK: ["Within budget", "b-ok"], WARNING: ["Warning", "b-warn"], CRITICAL: ["Critical", "b-alert"], EXHAUSTED: ["Budget used up", "b-alert"], PAUSED: ["Paused", "b-alert"] };
const HEALTH_TONE: Record<string, string> = { HEALTHY: "b-ok", DEGRADED: "b-warn", FAILING: "b-alert", UNAVAILABLE: "b-alert", UNKNOWN: "b-neutral" };
const money = (n: number | null | undefined) => usd(n, 2), cents = (n: number | null | undefined) => usd(n, 4);
const ref = (m: string | null | undefined) => (m ? { provider: "openrouter", model: m } : null);
/** Sentence case for a server code ("PROVIDER_OUTAGE" -> "Provider outage"): the design system has no shouting labels. */
const say = (v: string): string => { const t = v.replaceAll("_", " ").toLowerCase(); return t.charAt(0).toUpperCase() + t.slice(1); };
const monthName = (ym: string) => new Date(`${ym.slice(0, 7)}-01T00:00:00Z`).toLocaleDateString("en-IN", { month: "long", year: "numeric", timeZone: "UTC" });
type LegT = { label: string; best: { modelId: string; approved: boolean } | null } | null;
const legCell = (l: LegT) => <span className="xs">{l?.best ? <>{l.best.modelId}{!l.best.approved && <span className="badge b-warn"> approve first</span>}</> : <span className="muted">{l ? `none listed (${l.label})` : "none"}</span>}</span>;

function GatewayBadge({ state }: { state: string }) { const [t, c] = GW_TEXT[state] ?? [say(state), "b-neutral"]; return <span className={`badge ${c}`} data-testid="gateway-state">{t}</span>; }
function BudgetBadge({ state }: { state: string }) { const [t, c] = BUDGET_TEXT[state] ?? [say(state), "b-neutral"]; return <span className={`badge ${c}`} data-testid="budget-state">{t}</span>; }
function Err({ e }: { e: unknown }) { const x = aiError(e); return <Banner label={x.title.toUpperCase()}>{x.detail}</Banner>; }

function Overview({ o, owner }: { o: AiOverviewT; owner: boolean }) {
  const gw = useAiGateway(), [msg, setMsg] = useState<string | null>(null), k = o.gateway.key, s = o.spend, p = o.policy, b = o.budget;
  return (
    <div className="grid" data-testid="ai-overview">
      <KeyFigures label="AI spend at a glance">
        <Stat icon="wallet" tone="blue" hot label="This month" value={<span className="num" data-testid="ai-month-spend">{money(s.monthCommittedUsd)}</span>} sub={<>of {money(b.hardLimitUsd)} · {s.usedPct}%</>} />
        <Stat icon="wallet" tone="blue" label="Remaining" value={<span className="num" data-testid="ai-remaining">{money(s.remainingUsd)}</span>} sub="this month" />
        <Stat icon="clock" tone="grey" label="Today" value={<span className="num">{money(s.dayCommittedUsd)}</span>} sub={<>budget {money(p.dailyTargetUsd)}</>} />
        <Stat icon="clock" tone="grey" label="This week" value={<span className="num">{money(s.weekCommittedUsd)}</span>} sub={<>budget {money(p.weeklyTargetUsd)}</>} />
        <Stat icon="decide" tone="blue" label="Requests" value={<span className="num">{s.monthRuns}</span>} sub={s.inFlight ? `${s.inFlight} running` : "this month"} />
      </KeyFigures>
      <RSection n={1} icon="wallet" className="page-block" id="ai-budget" title="Budget" aside={<BudgetBadge state={b.state} />}>
        <div className="grid" data-testid="ai-meters">
          <Meter label="Month" used={s.monthCommittedUsd} limit={b.hardLimitUsd} usedText={money(s.monthCommittedUsd)} limitText={money(b.hardLimitUsd)}
            note={<span data-testid="ai-thresholds">Warning at {money(b.warnUsd)} ({p.warnPct}%) · critical at {money(b.criticalUsd)} ({p.criticalPct}%) · AI stops at {money(b.hardLimitUsd)}{b.overrideUsd !== null ? <> (includes a {money(b.overrideUsd)} override for this month)</> : null}</span>} />
          <Meter label="Week" used={s.weekCommittedUsd} limit={p.weeklyTargetUsd} usedText={money(s.weekCommittedUsd)} limitText={money(p.weeklyTargetUsd)} />
          <Meter label="Today" used={s.dayCommittedUsd} limit={p.dailyTargetUsd} usedText={money(s.dayCommittedUsd)} limitText={money(p.dailyTargetUsd)} />
        </div>
        <p className="xs muted m-0">Monthly budget {money(p.monthlyTotalUsd)} · resets on the 1st (UTC) · USD. TWINS checks it in the database before every AI request.</p>
        <Explain summary="How spend is counted"><p className="xs m-0">{o.note} Actual this month {cents(s.monthActualUsd)}; estimated {cents(s.monthEstimatedUsd)}; uncertain {cents(s.monthUncertainUsd)}; reserved now {cents(s.reservedUsd)}.</p></Explain>
      </RSection>
      <RSection n={2} icon="plug" className="page-block" id="ai-conn" title="OpenRouter">
        <div className="grid">
          <dl className="kv stack" data-testid="ai-connection">
            <dt>Connection</dt><dd><GatewayBadge state={o.gateway.state} />{o.gateway.lastTestAt && <span className="xs muted"> · tested {formatIst(o.gateway.lastTestAt)}</span>}</dd>
            <dt>Used on OpenRouter</dt><dd>{k.usageMonthlyUsd === null ? <span className="muted">unknown</span> : <>{money(k.usageMonthlyUsd)} this month <span className="xs muted">(OpenRouter&rsquo;s figure)</span></>}</dd>
            <dt>Key limit on OpenRouter</dt><dd data-testid="ai-key-limit">{k.checkedAt === null ? <span className="muted">not checked</span> : k.limitUsd === null ? <span className="muted">none (optional)</span> : <>{money(k.limitUsd)} <span className="xs muted">· {k.limitReset ? `resets ${k.limitReset}` : "never resets"} · optional, set on openrouter.ai</span></>}</dd>
            <dt>Models</dt><dd>{o.gateway.catalogue.refreshedAt ? <>{o.gateway.catalogue.models ?? 0} listed · {formatIst(o.gateway.catalogue.refreshedAt)}</> : <span className="muted">never refreshed</span>}{o.gateway.catalogue.error && <span className="badge b-warn"> refresh failed</span>}</dd>
          </dl>
          {msg && <p role="status" className="small" data-testid="ai-gw-done"><b>{msg}</b></p>}
          {gw.isError && <Err e={gw.error} />}
          <div className="row g6">
            <Button disabled={gw.isPending || o.gateway.state !== "READY"} onClick={() => { setMsg(null); gw.mutate({ path: "gateway/check-key", body: {} }, { onSuccess: () => setMsg("Key checked.") }); }}>Check key</Button>
            <Button disabled={gw.isPending} onClick={() => { setMsg(null); gw.mutate({ path: "catalogue/refresh", body: {} }, { onSuccess: (r) => setMsg(`Models refreshed: ${r.models ?? 0} listed.`) }); }}>Refresh models</Button>
            <Link className="btn" href="/integrations" data-testid="ai-manage-connection">{owner ? "Manage connection" : "View connection"}</Link>
          </div>
          <p className="xs muted m-0">OpenRouter supplies the models and bills its own account. TWINS&rsquo;s budget does not depend on a limit set on openrouter.ai.</p>
        </div>
      </RSection>
      <RSection n={3} icon="bars" className="page-block" id="ai-agents-spend" title="Tasks this month">
        <DataTable caption="Task spend" rows={o.agents.filter((a) => a.enabled || a.runs > 0)} rowKey={(a) => a.task} columns={[
          { key: "a", header: "Task", render: (a) => <><b>{a.agent}</b>{!a.enabled && <span className="xs muted"> · off</span>}</> },
          { key: "s", header: "Spent", render: (a) => <span className="num">{cents(a.monthCommittedUsd)}</span> },
          { key: "l", header: "Allowance", render: (a) => <span className="num">{money(a.monthlyBudgetUsd)}</span> },
          { key: "n", header: "Requests", hideOnMobile: true, render: (a) => a.runs },
        ]} />
      </RSection>
    </div>
  );
}

/** Pause or resume ALL paid AI (the platform owner). Deterministic checks keep working either way. */
function AiSwitch({ p, owner }: { p: AiPolicyT; owner: boolean }) {
  const gw = useAiGateway(), [reason, setReason] = useState(""), [msg, setMsg] = useState<string | null>(null);
  return (
    <RSection n={4} icon="shield" className="page-block" id="ai-switch" title="AI switch">
      <div className="grid" data-testid="ai-switch">
        <p className="small m-0">{p.paused ? <><span className="badge b-alert">Paused</span> since {p.pausedAt ? formatIst(p.pausedAt) : "—"}{p.pausedReason ? <> · {p.pausedReason}</> : null}</> : <><span className="badge b-ok">On</span> AI requests are allowed within the budget.</>}</p>
        {msg && <p role="status" className="small" data-testid="ai-switch-done"><b>{msg}</b></p>}
        {gw.isError && <Err e={gw.error} />}
        {owner && (p.paused
          ? <div><Button variant="primary" disabled={gw.isPending} onClick={() => { setMsg(null); gw.mutate({ path: "pause", body: { version: p.version, paused: false } }, { onSuccess: () => setMsg("AI resumed.") }); }}>Resume AI</Button></div>
          : <form className="row g6" onSubmit={(e) => { e.preventDefault(); setMsg(null); gw.mutate({ path: "pause", body: { version: p.version, paused: true, reason: reason.trim() } }, { onSuccess: () => { setReason(""); setMsg("AI paused."); } }); }}>
              <Field id="ai-pause-reason" label="Reason" value={reason} maxLength={300} onChange={(e) => setReason(e.target.value)} />
              <Button type="submit" disabled={gw.isPending || reason.trim().length < 3}>Pause AI</Button>
            </form>)}
        <p className="xs muted m-0">Pausing stops every AI request at once, inside the database. Validation, risk, sizing, approval and paper trading are not affected.</p>
      </div>
    </RSection>
  );
}

const POLICY_FIELDS: ReadonlyArray<readonly [keyof AiPolicyT, string]> = [["monthlyTotalUsd", "Monthly budget (USD)"], ["warnPct", "Warning at (%)"], ["criticalPct", "Critical warning at (%)"], ["hardLimitPct", "Hard limit (% of budget)"], ["dailyTargetUsd", "Daily budget (USD)"], ["weeklyTargetUsd", "Weekly budget (USD)"],
  ["defaultRequestUsd", "Per request (USD)"], ["complexRequestUsd", "Per complex request (USD)"], ["maxInputTokens", "Max input tokens"], ["maxOutputTokens", "Max output tokens"], ["maxConcurrent", "Requests at once"]];
/**
 * The budget form, re-created for each policy version (so it always starts from the server's values); the result message lives in the parent and survives that.
 * Step 26: so does the SAVE itself. The mutation belongs to the parent (BudgetTab): since step 25 a save reports success only after the refresh, and that refresh re-creates this form,
 * so a mutation owned here could lose its "saved" callback when the form it belonged to was gone (TanStack calls mutate() callbacks only for a mounted observer).
 */
function PolicyForm({ p, owner, onSaved, gw }: { p: AiPolicyT; owner: boolean; onSaved: (m: string | null) => void; gw: ReturnType<typeof useAiGateway> }) {
  const [vals, setVals] = useState<Record<string, string>>(() => Object.fromEntries(POLICY_FIELDS.map(([k]) => [k, String(p[k])]))), [deny, setDeny] = useState(p.dataCollectionDeny), [zdr, setZdr] = useState(p.zeroDataRetention);
  return (
    <form className="grid" data-testid="ai-policy-form" onSubmit={(e) => { e.preventDefault(); onSaved(null); gw.mutate({ path: "policy", body: { version: p.version, ...Object.fromEntries(POLICY_FIELDS.map(([k]) => [k, Number(vals[k])])), dataCollectionDeny: deny, zeroDataRetention: zdr } }, { onSuccess: () => onSaved("Budget saved.") }); }}>
      {!owner && <p className="xs muted m-0">Only the platform owner changes the budget.</p>}
      <div className="ai-two">{POLICY_FIELDS.map(([k, l]) => <Field key={k} id={`pol-${k}`} label={l} value={vals[k] ?? ""} maxLength={9} inputMode="decimal" disabled={!owner} onChange={(e) => setVals({ ...vals, [k]: e.target.value })} />)}</div>
      <dl className="kv"><dt>Reset period</dt><dd>Calendar month (UTC)</dd><dt>Currency</dt><dd>USD</dd></dl>
      <label className="small"><input type="checkbox" checked={deny} disabled={!owner} onChange={(e) => setDeny(e.target.checked)} /> Only providers that do not store prompts</label>
      <label className="small"><input type="checkbox" checked={zdr} disabled={!owner} onChange={(e) => setZdr(e.target.checked)} /> Zero data retention only (fewer models)</label>
      {gw.isError && <Err e={gw.error} />}
      {owner && <div><Button type="submit" variant="primary" disabled={gw.isPending}>Save budget</Button></div>}
      <p className="xs muted m-0">Version {p.version} · changed {formatIst(p.updatedAt)}. TWINS never raises the budget or buys credits by itself.</p>
    </form>
  );
}
/** A budget override for the current calendar month only (the platform owner): extra USD on top of the hard limit, with a reason. It ends by itself when the month ends. */
function OverrideForm({ o, owner }: { o: AiOverviewT; owner: boolean }) {
  const gw = useAiGateway(), p = o.policy, active = o.budget.overrideUsd !== null, [amt, setAmt] = useState(""), [reason, setReason] = useState(""), [msg, setMsg] = useState<string | null>(null);
  return (
    <div className="grid" data-testid="ai-override">
      <p className="small m-0">{active ? <><span className="badge b-warn">Override {money(o.budget.overrideUsd)}</span> for {monthName(o.budget.month)}{p.overrideReason ? <> · {p.overrideReason}</> : null}</> : <span className="muted">No override this month.</span>}</p>
      {msg && <p role="status" className="small" data-testid="ai-override-done"><b>{msg}</b></p>}
      {gw.isError && <Err e={gw.error} />}
      {owner && <form className="row g6" onSubmit={(e) => { e.preventDefault(); setMsg(null); gw.mutate({ path: "override", body: { version: p.version, usd: Number(amt), reason: reason.trim() } }, { onSuccess: () => { setAmt(""); setReason(""); setMsg("Override set for this month."); } }); }}>
        <Field id="ai-ovr-usd" label="Extra this month (USD)" value={amt} maxLength={9} inputMode="decimal" onChange={(e) => setAmt(e.target.value)} />
        <Field id="ai-ovr-reason" label="Reason" value={reason} maxLength={300} onChange={(e) => setReason(e.target.value)} />
        <Button type="submit" disabled={gw.isPending || !(Number(amt) > 0) || reason.trim().length < 3}>Set override</Button>
        {active && <Button disabled={gw.isPending} onClick={() => { setMsg(null); gw.mutate({ path: "override", body: { version: p.version, clear: true } }, { onSuccess: () => setMsg("Override removed.") }); }}>Remove override</Button>}
      </form>}
      <p className="xs muted m-0">An override raises only this month&rsquo;s hard limit and ends by itself on the 1st (UTC). It is recorded with your reason.</p>
    </div>
  );
}
function AgentRow({ a, owner, busy, onSave }: { a: { agent: string; label: string; enabled: boolean; monthlyBudgetUsd: number | null; monthCommittedUsd: number; runs: number }; owner: boolean; busy: boolean; onSave: (b: Record<string, unknown>) => void }) {
  const [en, setEn] = useState(a.enabled), [cap, setCap] = useState(a.monthlyBudgetUsd === null ? "" : String(a.monthlyBudgetUsd));
  return (
    <li className="pcard" data-testid={`agent-budget-${a.agent}`}>
      <div className="pcard-head"><span className="pmark" aria-hidden="true">AI</span><h3>{a.label}</h3></div>
      <p className="pcard-text xs">Spent {cents(a.monthCommittedUsd)} this month · {a.runs} requests</p>
      <form className="grid" onSubmit={(e) => { e.preventDefault(); onSave({ agent: a.agent, enabled: en, monthlyBudgetUsd: cap.trim() === "" ? null : Number(cap) }); }}>
        <Field id={`ab-${a.agent}`} label="Own monthly cap (USD, empty = none)" value={cap} maxLength={9} inputMode="decimal" disabled={!owner} onChange={(e) => setCap(e.target.value)} />
        <div className="pcard-foot"><label className="small"><input type="checkbox" checked={en} disabled={!owner} onChange={(e) => setEn(e.target.checked)} /> May use AI</label>{owner && <Button type="submit" disabled={busy} aria-label={`Save ${a.label}`}>Save</Button>}</div>
      </form>
    </li>
  );
}
function AgentBudgets() {
  const q = useAiAgentBudgets(), gw = useAiGateway(), [msg, setMsg] = useState<string | null>(null), owner = q.data?.canEdit === true;
  return (
    <RSection n={5} icon="brain" className="page-block" id="ai-agent-budgets" title="Agents" aside={<LoadedAt updatedAt={q.dataUpdatedAt} />}>
      <div className="grid" data-testid="ai-agent-budgets">
        {msg && <p role="status" className="small" data-testid="ai-agent-budget-done"><b>{msg}</b></p>}
        {gw.isError && <Err e={gw.error} />}
        <DataRegion state={deriveState({ loading: q.isLoading, error: q.error, hasData: !!q.data, empty: (q.data?.agents.length ?? 0) === 0, privateRoute: false })} what="agent budgets" onRetry={() => void q.refetch()}>
          {q.data && <ul className="hub-grid" aria-label="Agent budgets">{q.data.agents.map((a) => <AgentRow key={`${a.agent}-${a.updatedAt}`} a={a} owner={owner} busy={gw.isPending} onSave={(body) => { setMsg(null); gw.mutate({ path: "agent-budgets", body }, { onSuccess: () => setMsg(`Saved ${a.label}.`) }); }} />)}</ul>}
        </DataRegion>
        <p className="xs muted m-0">Each AI request names the agent or module that asked for it. A switched-off agent gets no AI; a cap is checked with the task&rsquo;s own allowance (set in Routing) and the platform limits.</p>
      </div>
    </RSection>
  );
}
function History() {
  const h = useAiHistory();
  const label: Record<string, string> = { monthly_total_usd: "budget", hard_limit_pct: "hard %", warn_pct: "warning %", critical_pct: "critical %", daily_target_usd: "daily", weekly_target_usd: "weekly", paused: "paused", override_usd: "override" };
  return (
    <RSection n={6} icon="history" className="page-block" id="ai-history" title="Budget history" aside={<LoadedAt updatedAt={h.dataUpdatedAt} />}>
      <DataRegion state={deriveState({ loading: h.isLoading, error: h.error, hasData: !!h.data, empty: false, privateRoute: false })} what="budget history" onRetry={() => void h.refetch()}>
        {h.data && <div className="ai-two" data-testid="ai-history">
          <DataTable caption="Spend by month" rows={h.data.months} rowKey={(m) => m.month} columns={[
            { key: "m", header: "Month", render: (m) => monthName(m.month) },
            { key: "c", header: "Spent", render: (m) => <span className="num">{cents(m.committedUsd)}</span> },
            { key: "a", header: "Actual", hideOnMobile: true, render: (m) => <span className="num">{cents(m.actualUsd)}</span> },
            { key: "n", header: "Requests", render: (m) => m.runs },
          ]} />
          <DataTable caption="Budget changes" rows={h.data.versions} rowKey={(v) => String(v.version)} columns={[
            { key: "v", header: "Version", render: (v) => v.version },
            { key: "t", header: "When", render: (v) => <span className="xs">{formatIst(v.changedAt)}</span> },
            { key: "x", header: "Values", wrap: true, render: (v) => <span className="xs">{Object.entries(label).filter(([k]) => k in v.values && v.values[k] !== null).map(([k, l]) => `${l} ${String(v.values[k])}`).join(" · ")}</span> },
          ]} />
        </div>}
        {h.data && <p className="xs muted m-0" data-testid="ai-history-note">{h.data.note}</p>}
      </DataRegion>
    </RSection>
  );
}
function BudgetTab({ o, owner }: { o: AiOverviewT; owner: boolean }) {
  const [msg, setMsg] = useState<string | null>(null), policyGw = useAiGateway(); // step 26: outlives the form it saves (see PolicyForm)
  return (
    <div className="grid" data-testid="ai-budget-tab">
      <AiSwitch p={o.policy} owner={owner} /> {/* not re-created per version: its confirmation must survive the refresh it causes */}
      <RSection n={7} icon="scale" className="page-block" id="ai-policy" title="Budget settings">
        {msg && <p role="status" className="small" data-testid="ai-policy-done"><b>{msg}</b></p>}
        <PolicyForm key={o.policy.version} p={o.policy} owner={owner} onSaved={setMsg} gw={policyGw} />
      </RSection>
      <RSection n={8} icon="clock" className="page-block" id="ai-override-s" title="This month's override"><OverrideForm o={o} owner={owner} /></RSection>
      <AgentBudgets />
      <History />
    </div>
  );
}

function Models({ models, owner }: { models: AiModelT[]; owner: boolean }) {
  const health = useAiHealth(), act = useAdminAi(), [q, setQ] = useState(""), [show, setShow] = useState<"approved" | "preferred" | "all">("approved"), [msg, setMsg] = useState<string | null>(null), [sel, setSel] = useState<string | null>(null);
  const [pin, setPin] = useState(""), [pout, setPout] = useState(""), [pref, setPref] = useState("");
  const h = useMemo(() => new Map((health.data?.models ?? []).map((x) => [x.modelId, x])), [health.data]);
  const preferred = /^(deepseek|qwen)\/|^google\/gemini.*flash-lite/i;
  const shown = models.filter((m) => m.provider === "openrouter" && (show === "all" ? true : show === "approved" ? m.approval === "APPROVED" : preferred.test(m.modelId))).filter((m) => q.trim() === "" || `${m.modelId} ${m.displayName}`.toLowerCase().includes(q.trim().toLowerCase())).slice(0, 60);
  const detail = models.find((m) => m.provider === "openrouter" && m.modelId === sel) ?? null;
  const go = (path: "models/approval" | "models/price", body: Record<string, unknown>, ok: string) => { setMsg(null); act.mutate({ path, body }, { onSuccess: () => setMsg(ok) }); };
  return (
    <div className="grid" data-testid="ai-models">
      <div className="row g6">{(["approved", "preferred", "all"] as const).map((v) => <button key={v} type="button" className="chip" aria-pressed={show === v} onClick={() => setShow(v)}>{v === "approved" ? "Approved" : v === "preferred" ? "Preferred families" : "All"}</button>)}</div>
      <Field id="ai-mq" label="Search models" value={q} maxLength={60} onChange={(e) => setQ(e.target.value)} />
      {msg && <p role="status" className="small" data-testid="ai-model-done"><b>{msg}</b></p>}
      {act.isError && <Err e={act.error} />}
      {shown.length === 0 ? <p className="small muted m-0" data-testid="ai-models-empty">{show === "approved" ? "No model is approved yet. Look under Preferred families." : "No model matches."}</p> : (
        <ul className="hub-grid" aria-label="AI models">
          {shown.map((m) => { const x = h.get(m.modelId), caps = m.capabilities as Record<string, unknown>; return (
            <li key={m.modelId} className="pcard" data-testid={`model-card-${m.modelId}`}>
              <div className="pcard-head"><span className="pmark" aria-hidden="true">{m.modelId.slice(0, 2).toUpperCase()}</span><h3>{m.displayName}</h3></div>
              <div className="pcard-text"><code className="xs">{m.modelId}</code><p className="xs m-0">{price(m)}</p>{m.contextWindow && <p className="xs muted m-0">{m.contextWindow.toLocaleString("en-IN")} token context{caps["jsonMode"] === true ? " · JSON" : ""}{caps["free"] === true ? " · free variant (never used)" : ""}</p>}</div>
              <div className="pcard-foot">
                <span className="pcard-status"><span className={`badge ${m.approval === "APPROVED" ? "b-ok" : m.approval === "DISABLED" ? "b-alert" : "b-neutral"}`}>{say(m.approval)}</span>{x && <span className={`badge ${HEALTH_TONE[x.state] ?? "b-neutral"}`} title={`${x.ok} ok · ${x.invalid} invalid · ${x.failed} failed (7 days)`}>{say(x.state)}</span>}{!m.listed && <span className="badge b-alert">Not listed</span>}</span>
                {owner && <span className="row g6">{m.approval !== "APPROVED" ? <Button disabled={act.isPending || !m.listed} onClick={() => go("models/approval", { provider: "openrouter", model: m.modelId, approval: "APPROVED" }, `Approved ${m.modelId}.`)} aria-label={`Approve ${m.modelId}`}>Approve</Button> : <Button disabled={act.isPending} onClick={() => go("models/approval", { provider: "openrouter", model: m.modelId, approval: "DISABLED" }, `Disabled ${m.modelId}.`)} aria-label={`Disable ${m.modelId}`}>Disable</Button>}
                  <Button onClick={() => { setSel(m.modelId); setPin(m.inputPricePerMTok?.toString() ?? ""); setPout(m.outputPricePerMTok?.toString() ?? ""); setPref(m.priceReference ?? ""); }} aria-label={`Price ${m.modelId}`}>Price</Button></span>}
              </div>
            </li>); })}
        </ul>)}
      {owner && detail && (
        <form className="grid" data-testid="admin-ai-price" onSubmit={(e) => { e.preventDefault(); go("models/price", { provider: "openrouter", model: detail.modelId, inputPerMTok: Number(pin), outputPerMTok: Number(pout), reference: pref.trim() }, `Price recorded for ${detail.modelId}.`); }}>
          <h3 className="small">Verified price for {detail.modelId}</h3>
          <p className="xs muted">Current: {price(detail)}. OpenRouter&rsquo;s own price is refreshed with the catalogue; enter one only if you verified it on the official pricing page.</p>
          <Field id="aa-pin" label="Input USD per 1M tokens" value={pin} maxLength={10} inputMode="decimal" onChange={(e) => setPin(e.target.value)} />
          <Field id="aa-pout" label="Output USD per 1M tokens" value={pout} maxLength={10} inputMode="decimal" onChange={(e) => setPout(e.target.value)} />
          <Field id="aa-ref" label="Official pricing page (https)" value={pref} maxLength={250} onChange={(e) => setPref(e.target.value)} />
          <div className="row nowrap"><Button type="submit" disabled={act.isPending || pref.trim() === ""}>Record price</Button><Button disabled={act.isPending || detail.priceSource !== "ADMIN_ENTERED"} onClick={() => go("models/price", { provider: "openrouter", model: detail.modelId, clear: true }, "Price cleared.")}>Clear price</Button></div>
        </form>
      )}
    </div>
  );
}

function RouteCard({ r, approved, agent, owner, onSave, busy }: { r: AiRouteT; approved: string[]; agent: string; owner: boolean; onSave: (b: Record<string, unknown>) => void; busy: boolean }) {
  const [en, setEn] = useState(r.enabled), [p, setP] = useState(r.primary?.model ?? ""), [f, setF] = useState(r.fallback?.model ?? ""), [x, setX] = useState(r.escalation?.model ?? ""), [b, setB] = useState(String(r.monthlyBudgetUsd ?? "")), [qm, setQm] = useState(String(r.qualityMin ?? ""));
  const opts = (cur: string) => [...new Set([...approved, ...(cur ? [cur] : [])])];
  const sel = (id: string, l: string, v: string, set: (s: string) => void) => <div className="field"><label htmlFor={id}>{l}</label><select id={id} className="input" value={v} disabled={!owner} onChange={(e) => set(e.target.value)}><option value="">none</option>{opts(v).map((o) => <option key={o} value={o}>{o}</option>)}</select></div>;
  return (
    <li className="pcard" data-testid={`route-${r.task}`}>
      <div className="pcard-head"><span className="pmark" aria-hidden="true">AI</span><h3>{agent}</h3></div>
      <form className="grid" onSubmit={(e) => { e.preventDefault(); onSave({ task: r.task, enabled: en, primary: ref(p), fallback: ref(f), escalation: ref(x), ...(b !== "" ? { monthlyBudgetUsd: Number(b) } : {}), ...(qm !== "" ? { qualityMin: Number(qm) } : {}) }); }}>
        {sel(`p-${r.task}`, "Model", p, setP)}{sel(`f-${r.task}`, "If it fails", f, setF)}{sel(`x-${r.task}`, "If quality is low", x, setX)}
        <Explain summary="Limits"><div className="grid"><Field id={`b-${r.task}`} label="Monthly allowance (USD)" value={b} maxLength={8} inputMode="decimal" disabled={!owner} onChange={(e) => setB(e.target.value)} /><Field id={`q-${r.task}`} label="Minimum quality (0-1)" value={qm} maxLength={4} inputMode="decimal" disabled={!owner} onChange={(e) => setQm(e.target.value)} /><p className="xs muted m-0">{r.complex ? "Complex request ceiling" : "Default request ceiling"} · max {r.maxOutputTokens} output tokens</p></div></Explain>
        <div className="pcard-foot"><label className="small"><input type="checkbox" checked={en} disabled={!owner} onChange={(e) => setEn(e.target.checked)} /> On</label>{owner && <Button type="submit" disabled={busy} aria-label={`Save ${agent}`}>Save</Button>}</div>
      </form>
    </li>
  );
}
function Routing({ models, routes, agents, owner }: { models: AiModelT[]; routes: AiRouteT[]; agents: Record<string, string>; owner: boolean }) {
  const act = useAdminAi(), gw = useAiGateway(), recs = useAiRecommendations(owner), [msg, setMsg] = useState<string | null>(null), [enable, setEnable] = useState(true);
  const approved = models.filter((m) => m.provider === "openrouter" && m.approval === "APPROVED").map((m) => m.modelId);
  const order = Object.keys(agents);
  const shown = [...routes].filter((r) => order.includes(r.task)).sort((a, b) => order.indexOf(a.task) - order.indexOf(b.task));
  return (
    <div className="grid" data-testid="ai-routing">
      {msg && <p role="status" className="small" data-testid="admin-ai-done"><b>{msg}</b></p>}
      {(act.isError || gw.isError) && <Err e={act.error ?? gw.error} />}
      {owner && recs.data && (
        <RSection n={9} icon="bulb" className="page-block" id="ai-recs" title="Recommended models">
          <div className="grid" data-testid="ai-recommendations">
            <DataTable caption="Recommended routing" rows={recs.data.tasks} rowKey={(t) => t.task} columns={[
              { key: "a", header: "Agent", render: (t) => t.agent },
              { key: "p", header: "Model", wrap: true, render: (t) => legCell(t.primary) },
              { key: "f", header: "If it fails", wrap: true, hideOnMobile: true, render: (t) => legCell(t.fallback) },
              { key: "x", header: "If quality is low", wrap: true, hideOnMobile: true, render: (t) => legCell(t.escalation) },
            ]} />
            <div className="row g6"><label className="small"><input type="checkbox" checked={enable} onChange={(e) => setEnable(e.target.checked)} /> Switch the agents on</label>
              <Button variant="primary" disabled={gw.isPending} onClick={() => { setMsg(null); gw.mutate({ path: "routes/apply-recommended", body: { tasks: recs.data.tasks.map((t) => t.task), enable } }, { onSuccess: (r) => { const ok = (r.results ?? []).filter((x) => x.applied).length, no = (r.results ?? []).length - ok; setMsg(`Applied to ${ok} agent${ok === 1 ? "" : "s"}${no ? `; ${no} need an approved model first` : ""}.`); } }); }}>Apply recommended</Button></div>
            <p className="xs muted m-0">Balanced routing: economical models first (DeepSeek Flash, then Qwen Flash), DeepSeek Pro only when an answer is weak and the budget is below its critical level. Chosen by JSON reliability, availability, latency and price, never price alone. Only approved models are ever assigned.</p>
          </div>
        </RSection>
      )}
      <ul className="hub-grid" aria-label="Agent routing">{shown.map((r) => <RouteCard key={`${r.task}-${r.updatedAt}`} r={r} agent={agents[r.task] ?? say(r.task)} approved={approved} owner={owner} busy={act.isPending} onSave={(body) => { setMsg(null); act.mutate({ path: "routes", body }, { onSuccess: () => setMsg(`Saved ${agents[r.task] ?? r.task}.`) }); }} />)}</ul>
    </div>
  );
}

function Spending({ o, agents }: { o: AiOverviewT; agents: Record<string, string> }) {
  const gw = useAiGateway(), [msg, setMsg] = useState<string | null>(null);
  const [range, setRange] = useState<"7" | "30" | "90">("30"), [model, setModel] = useState(""), [task, setTask] = useState("");
  const since = useMemo(() => new Date(Date.now() - Number(range) * 86_400_000).toISOString(), [range]), a = useAiAnalytics({ since, model, task });
  return (
    <div className="grid" data-testid="ai-spending">
      <RSection n={10} icon="pulse" className="page-block" id="ai-usage" title="Usage" aside={<LoadedAt updatedAt={a.dataUpdatedAt} />}>
        <div className="grid">
          <div className="row g6">{(["7", "30", "90"] as const).map((r) => <button key={r} type="button" className="chip" aria-pressed={range === r} onClick={() => setRange(r)}>{r} days</button>)}
            <select aria-label="Model" className="input input-sm" value={model} onChange={(e) => setModel(e.target.value)}><option value="">All models</option>{(a.data?.byModel ?? []).map((m) => <option key={m.key} value={m.key}>{m.key}</option>)}</select>
            <select aria-label="Task" className="input input-sm" value={task} onChange={(e) => setTask(e.target.value)}><option value="">All tasks</option>{Object.entries(agents).map(([t, l]) => <option key={t} value={t}>{l}</option>)}</select></div>
          <DataRegion state={deriveState({ loading: a.isLoading, error: a.error, hasData: !!a.data, empty: false, privateRoute: false })} what="usage" onRetry={() => void a.refetch()}>
            {a.data && <>
              <KeyFigures label="Usage figures">
                <Stat icon="wallet" tone="blue" label="Actual cost" value={<span className="num" data-testid="ai-actual">{cents(a.data.totals.actualUsd)}</span>} sub={a.data.totals.estimatedUsd > 0 ? <>+ {cents(a.data.totals.estimatedUsd)} estimated</> : "reported by OpenRouter"} />
                <Stat icon="decide" tone="blue" label="Requests" value={<span className="num">{a.data.totals.requests}</span>} sub={<>{a.data.totals.successful} ok · {a.data.totals.failed} failed · {a.data.totals.budgetBlocked} blocked</>} />
                <Stat icon="wallet" tone="blue" label="Tokens" value={<span className="num">{a.data.totals.inputTokens.toLocaleString("en-IN")}</span>} sub={<>in · {a.data.totals.outputTokens.toLocaleString("en-IN")} out · {a.data.totals.cachedTokens.toLocaleString("en-IN")} cached</>} />
                <Stat icon="clock" tone="grey" label="Latency" value={<span className="num">{a.data.totals.meanLatencyMs === null ? "—" : `${a.data.totals.meanLatencyMs} ms`}</span>} sub="average" />
                <Stat icon="chip" tone="grey" label="Fallback · escalation" value={<span className="num">{a.data.totals.fallbacks} · {a.data.totals.escalations}</span>} sub={<>{a.data.totals.fallbackRate ?? 0}% · {a.data.totals.escalationRate ?? 0}%</>} />
              </KeyFigures>
              {a.data.daily.length > 0 && <svg className="spendbars" role="img" aria-label="Daily AI cost" viewBox={`0 0 ${a.data.daily.length * 10} 100`} preserveAspectRatio="none" data-testid="ai-daily-chart"><g transform="translate(0,100) scale(1,-1)">{a.data.daily.map((d, i) => <rect key={d.day} x={i * 10 + 1} y={0} width={8} height={d.barPct ?? 0}><title>{`${d.day}: ${cents(d.actualUsd)} actual, ${d.requests} requests`}</title></rect>)}</g></svg>}
              <div className="ai-two">
                <DataTable caption="Cost per model" rows={a.data.byModel} rowKey={(r) => r.key} columns={[{ key: "m", header: "Model", wrap: true, render: (r) => <span className="xs">{r.key}</span> }, { key: "c", header: "Actual", render: (r) => <span className="num">{cents(r.actualUsd)}</span> }, { key: "e", header: "Estimated", hideOnMobile: true, render: (r) => <span className="num">{cents(r.estimatedUsd)}</span> }, { key: "s", header: "Success", render: (r) => (r.successRate === null ? "—" : `${r.successRate}%`) }]} />
                <DataTable caption="Cost per agent" rows={a.data.byAgent} rowKey={(r) => r.key} columns={[{ key: "a", header: "Agent", render: (r) => r.agent ?? say(r.key) }, { key: "c", header: "Actual", render: (r) => <span className="num">{cents(r.actualUsd)}</span> }, { key: "n", header: "Requests", render: (r) => r.requests }]} />
                <DataTable caption="Cost per task" rows={a.data.byTask} rowKey={(r) => r.key} columns={[{ key: "a", header: "Task", render: (r) => r.agent ?? say(r.key) }, { key: "c", header: "Actual", render: (r) => <span className="num">{cents(r.actualUsd)}</span> }, { key: "n", header: "Requests", render: (r) => r.requests }]} />
              </div>
            </>}
          </DataRegion>
        </div>
      </RSection>
      <RSection n={11} icon="coins" className="page-block" id="ai-reconcile" title="Estimated costs">
        <div className="grid" data-testid="ai-reconcile">
          <p className="small m-0">Estimated this month: <b className="num">{cents(o.spend.monthEstimatedUsd)}</b>. When OpenRouter did not report a cost with the answer, TWINS counts an estimate; checking replaces it with OpenRouter&rsquo;s actual figure.</p>
          {msg && <p role="status" className="small" data-testid="ai-reconcile-done"><b>{msg}</b></p>}
          {gw.isError && <Err e={gw.error} />}
          <div><Button disabled={gw.isPending || o.gateway.state !== "READY"} onClick={() => { setMsg(null); gw.mutate({ path: "reconcile", body: {} }, { onSuccess: (r) => setMsg(r.checked ? `Checked ${r.checked}: ${r.reconciled ?? 0} updated to actual${r.pending ? `, ${r.pending} not available yet` : ""}${r.failed ? `, ${r.failed} failed` : ""}.` : "Nothing to check: every cost is already actual.") }); }}>Check with OpenRouter</Button></div>
        </div>
      </RSection>
    </div>
  );
}

function Monitoring({ agents }: { agents: Record<string, string> }) {
  const health = useAiHealth(), [failures, setFailures] = useState(false), rq = useAiRequests(failures);
  return (
    <div className="grid" data-testid="ai-monitoring">
      <RSection n={12} icon="gauge" className="page-block" id="ai-health" title="Model health (7 days)" aside={<LoadedAt updatedAt={health.dataUpdatedAt} />}>
        <DataRegion state={deriveState({ loading: health.isLoading, error: health.error, hasData: !!health.data, empty: (health.data?.models.length ?? 0) === 0, privateRoute: false })} what="model health" emptyHint="No approved model has been used yet." onRetry={() => void health.refetch()}>
          {health.data && <ul className="hub-grid" aria-label="Model health">{health.data.models.map((m) => <li key={m.modelId} className="pcard" data-testid={`health-${m.modelId}`}><div className="pcard-head"><span className={`hdot ${m.state.toLowerCase()}`} aria-hidden="true" /><h3>{m.displayName}</h3></div><p className="pcard-text xs">{m.attempts} requests · {m.ok} ok · {m.invalid} invalid · {m.failed} failed{m.meanLatencyMs !== null ? ` · ${m.meanLatencyMs} ms` : ""}</p><div className="pcard-foot"><span className={`badge ${HEALTH_TONE[m.state] ?? "b-neutral"}`}>{say(m.state)}</span>{m.lastFailure && <span className="xs muted">last: {say(m.lastFailure)}</span>}</div></li>)}</ul>}
        </DataRegion>
      </RSection>
      <RSection n={13} icon="list" className="page-block" id="ai-requests" title="Requests" aside={<LoadedAt updatedAt={rq.dataUpdatedAt} />}>
        <div className="grid">
          <div className="row g6"><button type="button" className="chip" aria-pressed={!failures} onClick={() => setFailures(false)}>All</button><button type="button" className="chip" aria-pressed={failures} onClick={() => setFailures(true)} data-testid="ai-failures-only">Errors</button></div>
          <DataRegion state={deriveState({ loading: rq.isLoading, error: rq.error, hasData: !!rq.data, empty: (rq.data?.requests.length ?? 0) === 0, privateRoute: false })} what="requests" emptyHint={failures ? "No errors." : "No request yet."} onRetry={() => void rq.refetch()}>
            {rq.data && <DataTable wide caption="Recent AI requests" rows={rq.data.requests} rowKey={(r) => `${r.runId ?? r.occurredAt}${r.model}${r.routeRole}${r.attempt}${r.outcome}`} columns={[
              { key: "t", header: "When", render: (r) => <span className="xs">{formatIst(r.occurredAt)}</span> },
              { key: "a", header: "Task", render: (r) => <>{agents[r.task] ?? say(r.task)}{r.agent && <span className="xs muted"> · {r.agent}</span>}</> },
              { key: "m", header: "Model", wrap: true, hideOnMobile: true, render: (r) => <span className="xs">{r.actualModel ?? r.model}{r.routeRole !== "PRIMARY" && <span className="badge b-neutral"> {say(r.routeRole)}</span>}</span> },
              { key: "o", header: "Result", wrap: true, render: (r) => r.outcome === "OK" ? <span className="badge b-ok">OK</span> : <span title={AI_CODE[r.failureClass ?? ""] ?? ""}><span className={`badge ${r.outcome === "BUDGET_BLOCKED" ? "b-warn" : "b-alert"}`}>{say(r.failureClass ?? r.outcome)}</span></span> },
              { key: "c", header: "Cost", hideOnMobile: true, render: (r) => <span className="xs">{r.providerCostUsd !== null ? cents(r.providerCostUsd) : r.costUsd > 0 ? <>{cents(r.costUsd)} est.</> : "—"}</span> },
              { key: "l", header: "Time", hideOnMobile: true, render: (r) => <span className="xs">{r.latencyMs} ms</span> },
            ]} />}
          </DataRegion>
        </div>
      </RSection>
    </div>
  );
}

/** A quick, owner-or-admin try of one agent: text in, a labelled AI proposal out (with the deterministic reading for Telegram). Never a trade. */
function TryAgent() {
  const run = useAiAgentRun(), [agent, setAgent] = useState("telegram-extraction"), [text, setText] = useState("");
  const r = run.data, accepted = r ? (r.run.quality?.accepted === "ESCALATION" && r.escalation ? r.escalation : r.run) : null;
  return (
    <RSection n={14} icon="flask" className="page-block" folded id="ai-try" title="Try an agent">
      <form className="grid" data-testid="ai-try" onSubmit={(e) => { e.preventDefault(); run.mutate({ agent, idempotencyKey: `try-${Date.now()}`, text }); }}>
        <div className="field"><label htmlFor="ai-try-agent">Agent</label><select id="ai-try-agent" className="input" value={agent} onChange={(e) => setAgent(e.target.value)}><option value="telegram-extraction">Telegram extraction</option><option value="signal-classification">Signal classification</option><option value="admin-assistant">Admin assistant</option></select></div>
        <div className="field"><label htmlFor="ai-try-text">Text</label><textarea id="ai-try-text" className="input" rows={3} maxLength={1600} value={text} onChange={(e) => setText(e.target.value)} /></div>
        <div><Button type="submit" disabled={run.isPending || text.trim().length < 3}>Run</Button></div>
        {run.isError && <Err e={run.error} />}
        {r && accepted && <div className="grid" data-testid="ai-try-result" role="status">
          <p className="small m-0"><span className="badge b-neutral">AI_DERIVED · advisory</span> {accepted.status === "SUCCEEDED" ? <>by {accepted.model}{r.escalation ? " (escalated)" : ""}</> : <b>{AI_CODE[accepted.errorCode ?? ""] ?? say(accepted.errorCode ?? accepted.status)}</b>}</p>
          {accepted.output && <pre className="xs pre">{JSON.stringify(Object.fromEntries(Object.entries(accepted.output).filter(([k]) => !k.startsWith("_"))), null, 1)}</pre>}
          {r.deterministic && <p className="xs m-0">TWINS parser: <b>{String(r.deterministic["kind"])}</b>{r.agreement && <> · agrees on {Object.entries(r.agreement).filter(([, v]) => v === true).map(([k]) => k).join(", ") || "nothing"}</>}. A proposal never becomes a signal.</p>}
        </div>}
      </form>
    </RSection>
  );
}

export function AdminAiScreen() {
  const ov = useAiOverview(), models = useAiModels(true), routes = useAiRoutes(true), [tab, setTab] = useState<Tab>("overview");
  const o = ov.data, owner = o?.canEdit === true, agents = useMemo(() => Object.fromEntries((o?.agents ?? []).map((a) => [a.task, a.agent])), [o]);
  const stop = o?.alerts.filter((a) => a.level !== "INFO") ?? [];
  return (
    <>
      <PageHead title="AI control centre" subtitle="TWINS's own AI budget, approved models, agent routing and spend." status={o ? <><GatewayBadge state={o.gateway.state} /> <BudgetBadge state={o.budget.state} /></> : undefined} facts={<span className="small">OpenRouter models · TWINS budget · advisory output, never a trade</span>}>
        <p>OpenRouter supplies the models. TWINS decides how much is spent, which models are used, which agents may use them and when AI requests stop. AI explains and proposes; validation, risk, sizing, approval and orders stay deterministic.</p>
      </PageHead>
      <div className="grid">
        {stop.map((a) => <div key={a.code} className="banner" role="alert" data-testid={`ai-alert-${a.code}`}><b>{a.level === "STOP" ? "AI STOPPED" : "AI BUDGET"}</b><span>{a.text}</span></div>) /* a reached limit is never folded (content rules): the whole text, not a Brief */}
        {o?.alerts.filter((a) => a.level === "INFO").map((a) => <p key={a.code} className="small muted m-0" data-testid={`ai-alert-${a.code}`}>{a.text}</p>)}
        <div className="hub-tabs rhub-tabs" role="tablist" aria-label="AI control centre sections">{TABS.map(([id, t]) => <button key={id} type="button" role="tab" id={`ai-tab-${id}`} aria-selected={tab === id} aria-controls="ai-panel" onClick={() => setTab(id)}>{t}</button>)}</div>
        <div className="grid" role="tabpanel" id="ai-panel" aria-labelledby={`ai-tab-${tab}`}>
          <DataRegion state={deriveState({ loading: ov.isLoading, error: ov.error, hasData: !!o, empty: false, privateRoute: false })} what="the AI control centre" deniedNote="Only an administrator opens the AI control centre." onRetry={() => void ov.refetch()}>
            {o && tab === "overview" && <><Overview o={o} owner={owner} /><TryAgent /></>}
            {o && tab === "budget" && <BudgetTab o={o} owner={owner} />}
            {o && tab === "models" && <Models models={models.data?.models ?? []} owner={owner} />}
            {o && tab === "routing" && <Routing models={models.data?.models ?? []} routes={routes.data?.routes ?? []} agents={agents} owner={owner} />}
            {o && tab === "spending" && <Spending o={o} agents={agents} />}
            {o && tab === "monitoring" && <Monitoring agents={agents} />}
          </DataRegion>
        </div>
      </div>
    </>
  );
}
