"use client";
/**
 * ADMIN · AI agents (path /admin/ai; sections by ?s=agents|models|budget|spend, the Dashboard's Spend page links to ?s=spend for reconciling).
 *  - agents: every AI task route and its on/off state, model and month spend; the two Telegram-sourced tasks are shown as blocked by the Telegram AI gate.
 *  - models: the approved OpenRouter models and their recent health; the OpenRouter connection facts (never a key).
 *  - budget: where the month stands against the internal hard stop, the AI switch (pause / resume) and per-agent budgets.
 *  - spend: actual, estimated and uncertain spend; checking estimates with OpenRouter; uncertain AI / Apify reservations with the evidenced reconciliation; the ledger; recent requests.
 * Every write is an existing hook behind a Dialog; anything that turns AI on says it may cost money and names the budget that bounds it. Only the platform owner (canEdit) changes
 * anything; other administrators read. Money is shown as the server sent it (presentation rounding only, never summed here).
 */
import { useSearchParams } from "next/navigation";
import { useRef, useState } from "react";
import { RefreshCw } from "lucide-react";
import { useQueryClient } from "@tanstack/react-query";
import type { PublicUser } from "@twins/api-contracts";
import { AI_CODE, aiError, useAdminAi, useAiAgentBudgets, useAiAgents, useAiGateway, useAiHealth, useAiHistory, useAiModels, useAiOverview, useAiRequests, useAiRoutes } from "@/api/aiHooks";
import type { AiModelT, AiOverviewT, AiRouteT } from "@/api/aiTypes";
import { RECONCILE_REFUSAL, useOpsBudgets, useOpsReconciliations, useOpsReservations, useReconcile } from "@/api/opsHooks";
import type { UncertainItemT } from "@/api/opsTypes";
import { formatDecimal, formatIst, roundDecimalString } from "@/lib/format";
import { Badge, Button, Card, Chips, Dialog, Empty, Freshness, KeyValue, Notice, Region, SelectField, Switch, Table, TextArea, TextField, type Tone } from "@/design/ui";
import { AreaTabs, ConsolePage, Fig, Summary } from "./console";
import { attemptKey, words } from "../shared/parts";

type S = "agents" | "models" | "budget" | "spend";
const SECTIONS: Array<{ id: S; label: string }> = [{ id: "agents", label: "Agents" }, { id: "models", label: "Models" }, { id: "budget", label: "Budget" }, { id: "spend", label: "Spend" }];
/** What each section is for, in one sentence. */
const PURPOSE: Record<S, string> = {
  agents: "Each agent is one AI task: what it does, whether it is on, its allowance and spend this month, and when it last sent a request.",
  models: "The OpenRouter models TWINS may use. Only an approved model can be given to an agent; health shows whether each one has been answering.",
  budget: "The monthly hard stop that bounds all AI spend, the switch that pauses every AI request, and each module's own permission and cap.",
  spend: "What AI and Apify cost this month, which costs are still estimates, and which reservations wait for your evidence before they settle.",
};
/** What each AI task does, in plain words (the task code stays visible beside it). */
const TASK_TEXT: Record<string, string> = {
  RESEARCH_SUMMARY: "Summarises a research package in plain words.", NEWS_CLASSIFICATION: "Sorts incoming news items by topic and relevance.", SENTIMENT: "Reads the tone of news text: positive, negative or neutral.",
  EVENT_EXTRACTION: "Pulls dated market events out of news text.", MARKET_COMMENTARY: "Writes a short market commentary from recorded data.", STRATEGY_EXPLANATION: "Explains a research strategy in plain words.",
  DECISION_EXPLANATION: "Explains why a decision was reached, from its recorded evidence.", GENERAL_ASSISTANT: "Answers an administrator's general questions.", INTEGRATION_DIAGNOSIS: "Diagnoses a failing integration from its recorded checks.",
  TELEGRAM_EXTRACTION: "Would read trade calls out of Telegram messages. Blocked by the Telegram AI gate.", SIGNAL_CLASSIFICATION: "Would sort Telegram messages into signals and chatter. Blocked by the Telegram AI gate.",
  NEWS_SUMMARY: "Summarises news items.", CHALLENGER_EXPLANATION: "Explains the research challenger's objections to a trade.", OPTIONS_EXPLANATION: "Explains an options position's structure and risk.", LEARNING_EXPLANATION: "Explains what paper outcomes showed about a strategy.",
};
const HEALTH_TEXT: Record<string, string> = { HEALTHY: "Working", DEGRADED: "Some failures", FAILING: "Failing", UNAVAILABLE: "Unavailable", UNKNOWN: "No evidence yet" };
const CATEGORY_TEXT: Record<string, string> = { AI_UNCERTAIN_COST: "AI request: cost uncertain", AI_UNSETTLED: "AI request: never settled", NEWS_START_UNCERTAIN: "Apify run: may not have started", NEWS_RUN_UNSETTLED: "Apify run: never settled" };
const category = (c: string): string => CATEGORY_TEXT[c] ?? words(c);

/* ── display helpers (presentation rounding of the server's figure, done on the digits) ─────────── */
const dp = (n: number | null | undefined, places: number): string | null => { if (n === null || n === undefined) return null; const s = formatDecimal(roundDecimalString(String(n), places)); return s === "—" ? null : s; };
const usd = (n: number | null | undefined, places = 2): string => { const s = dp(n, places); return s === null ? "Not available" : s.startsWith("−") ? `−$${s.slice(1)}` : `$${s}`; };
const usd4 = (n: number | null | undefined): string => usd(n, 4);
const GW: Record<string, [string, Tone]> = { READY: ["Connected", "ok"], NOT_CONNECTED: ["Not connected", "off"], NO_CREDENTIAL: ["No key", "warn"], NOT_TESTED: ["Test needed", "warn"], AUTH_FAILED: ["Key refused", "bad"], DISABLED: ["Switched off", "warn"], AMBIGUOUS: ["Two connections", "bad"] };
const BUDGET: Record<string, [string, Tone]> = { OK: ["Within budget", "ok"], WARNING: ["Warning", "warn"], CRITICAL: ["Critical", "bad"], EXHAUSTED: ["Budget used up", "bad"], PAUSED: ["Paused", "bad"] };
const HEALTH: Record<string, Tone> = { HEALTHY: "ok", DEGRADED: "warn", FAILING: "bad", UNAVAILABLE: "bad", UNKNOWN: "off" };
const pick = (m: Record<string, [string, Tone]>, k: string): [string, Tone] => m[k] ?? [words(k), "off"];
/** Tasks fed by Telegram text: the server refuses to route or enable them (Telegram AI-terms gate), so they never run. */
const TELEGRAM_TASKS = new Set(["TELEGRAM_EXTRACTION", "SIGNAL_CLASSIFICATION"]);
function Refused({ e }: { e: unknown }) { const x = aiError(e); return <Notice tone="bad" title={`${x.title}.`}><span role="alert">{x.detail}</span></Notice>; }
const OwnerOnly = () => <p className="faint small">Only the platform owner changes AI settings. You can read everything here.</p>;
const CostNote = ({ o }: { o: AiOverviewT | undefined }) => (
  <Notice tone="warn" title="This may cost money.">AI requests are paid to OpenRouter. Spend is bounded by the AI budget{o ? <>: AI stops at {usd(o.budget.hardLimitUsd)} this month, with {usd(o.spend.remainingUsd)} remaining</> : null}. TWINS checks the budget in the database before every request.</Notice>
);

/** One page for /admin/ai; the section comes from ?s=. The role gate ran before this rendered, so `user` and `path` are not needed here. */
// eslint-disable-next-line @typescript-eslint/no-unused-vars
export function AiScreen(props: { user: PublicUser; path: string }) {
  const sp = useSearchParams(), qc = useQueryClient(), ov = useAiOverview(), o = ov.data;
  const s: S = SECTIONS.some((x) => x.id === sp?.get("s")) ? (sp?.get("s") as S) : "agents";
  const refresh = () => { for (const k of ["ai-overview", "ai-routes", "ai-models", "ai-health", "ai-agent-budgets", "ai-history", "ai-requests", "ops"]) void qc.invalidateQueries({ queryKey: [k] }); };
  const [gw, gwTone] = o ? pick(GW, o.gateway.state) : ["", "off" as Tone], [bs, bsTone] = o ? pick(BUDGET, o.budget.state) : ["", "off" as Tone];
  return (
    <ConsolePage path="/admin/ai" title="AI agents" purpose="TWINS's own AI: which agents may use it, the models they use, the budget that bounds them, and what they spent."
      meta={o ? <span className="row"><Badge tone={gwTone}>OpenRouter: {gw}</Badge><Badge tone={bsTone}>{bs}</Badge></span> : undefined}
      actions={<Button onClick={refresh}><RefreshCw aria-hidden />Refresh</Button>}
      tabs={<AreaTabs label="AI sections" current={`/admin/ai?s=${s}`} items={SECTIONS.map((x) => ({ href: `/admin/ai?s=${x.id}`, label: x.label }))} />}>
      {o && o.alerts.filter((a) => a.level !== "INFO").map((a) => <Notice key={a.code} tone={a.level === "STOP" ? "bad" : "warn"}>{a.text}</Notice>)}
      <AiKpis o={o} loading={ov.isLoading} />
      {o && !o.canEdit && <OwnerOnly />}
      <p className="cs-note">{PURPOSE[s]}</p>
      {s === "agents" ? <Agents o={o} /> : s === "models" ? <Models o={o} q={ov} /> : s === "budget" ? <Budget q={ov} /> : <Spend o={o} />}
    </ConsolePage>
  );
}

/* ── key figures (server figures only, formatted; counts of rows the server listed) ─────────── */
function AiKpis({ o, loading }: { o: AiOverviewT | undefined; loading: boolean }) {
  const routes = useAiRoutes(true), models = useAiModels(true), res = useOpsReservations();
  const why = (l: boolean) => (l ? "Loading" : "Could not be read");
  const rs = routes.data?.routes, usable = rs?.filter((r) => !TELEGRAM_TASKS.has(r.task)), on = usable?.filter((r) => r.enabled).length, blocked = rs ? rs.length - (usable?.length ?? 0) : 0;
  const approved = models.data?.models.filter((m) => m.approval === "APPROVED" && m.provider === "openrouter").length;
  const allowed = o?.agentBudgets.filter((a) => a.enabled).length, items = res.data?.items, aiU = items?.filter((i) => i.kind === "AI").length ?? 0;
  const [bs, bsTone] = o ? pick(BUDGET, o.budget.state) : ["", "off" as Tone];
  return (
    <Summary label="AI key figures">
      <Fig href="/admin/ai?s=agents" label="Agents switched on" value={on === undefined || !usable ? null : `${on} of ${usable.length}`} missing={why(routes.isLoading)} sub={blocked ? `${blocked} more blocked by the Telegram AI gate` : "AI task routes"} tone={on ? "ok" : "off"} testId="kpi-ai-routes" />
      <Fig href="/admin/ai?s=budget" label="Modules allowed AI" value={allowed === undefined || !o ? null : `${allowed} of ${o.agentBudgets.length}`} missing={why(loading)} sub="agent budgets" tone={allowed ? "info" : "off"} testId="kpi-ai-allowed" />
      <Fig href="/admin/ai?s=models" label="Approved models" value={approved === undefined ? null : String(approved)} missing={why(models.isLoading)} sub={approved === 0 ? "no agent can use AI until one is" : "OpenRouter"} tone={approved === 0 ? "warn" : approved ? "ok" : "off"} testId="kpi-ai-models" />
      <Fig href="/admin/ai?s=budget" label="Spent this month" value={o ? usd(o.spend.monthCommittedUsd) : null} missing={why(loading)} sub={o ? `of ${usd(o.budget.hardLimitUsd)} · ${dp(o.spend.usedPct, 1) ?? "—"}% used · ${bs.toLowerCase()}` : undefined} tone={o ? bsTone : "off"} testId="kpi-ai-spend" />
      <Fig href="/admin/ai?s=budget" label="AI switch" value={o ? (o.policy.paused ? "Paused" : "On") : null} missing={why(loading)} sub={o ? (o.policy.paused ? `since ${formatIst(o.policy.pausedAt)}` : "requests allowed within the budget") : undefined} tone={o ? (o.policy.paused ? "bad" : "ok") : "off"} testId="kpi-ai-switch" />
      <Fig href="/admin/ai?s=spend" label="Uncertain reservations" value={items ? String(items.length) : null} missing={why(res.isLoading)} sub={items ? (items.length ? `${aiU} AI · ${items.length - aiU} Apify · need evidence` : "everything is settled") : undefined} tone={items ? (items.length ? "warn" : "ok") : "off"} testId="kpi-ai-uncertain" />
    </Summary>
  );
}

/* ── agents ──────────────────────────────────────────────────────────────── */
function Agents({ o }: { o: AiOverviewT | undefined }) {
  const routes = useAiRoutes(true), recent = useAiRequests(false), act = useAdminAi(), owner = o?.canEdit === true, [ask, setAsk] = useState<{ r: AiRouteT; on: boolean } | null>(null), [done, setDone] = useState<string | null>(null);
  const agentOf = (task: string) => o?.agents.find((a) => a.task === task);
  /** The newest request per task among the recent requests the server listed (ISO timestamps compare as text). */
  const lastOf = (task: string): string | null => (recent.data?.requests ?? []).reduce<string | null>((m, r) => (r.task === task && (m === null || r.occurredAt > m) ? r.occurredAt : m), null);
  const state = (r: AiRouteT): [string, Tone] => TELEGRAM_TASKS.has(r.task) ? ["Blocked: Telegram AI gate", "bad"] : r.enabled ? (o?.policy.paused ? ["On, but AI is paused", "warn"] : ["On: sends requests", "ok"]) : r.primary ? ["Off", "off"] : ["Off: no model chosen", "off"];
  const name = (task: string) => agentOf(task)?.agent ?? words(task);
  const send = () => {
    if (!ask) return; const r = ask.r;
    const pair = (p: { model: string } | null | undefined) => (p ? { provider: "openrouter", model: p.model } : null);
    act.mutate({ path: "routes", body: { task: r.task, enabled: ask.on, primary: pair(r.primary), fallback: pair(r.fallback), escalation: pair(r.escalation), ...(r.monthlyBudgetUsd !== undefined ? { monthlyBudgetUsd: r.monthlyBudgetUsd } : {}), ...(r.qualityMin !== undefined ? { qualityMin: r.qualityMin } : {}) } },
      { onSuccess: () => { setDone(`${name(r.task)} is now ${ask.on ? "on" : "off"}.`); setAsk(null); } });
  };
  return (
    <Region q={routes} what="the AI routes" isEmpty={(d) => d.routes.length === 0} empty={<Card><Empty title="No AI route is configured">An agent appears here once the server registers its AI task. Until then no AI request can be sent.</Empty></Card>}>{(d) => (<>
      <Notice>The two tasks that read Telegram text are refused by the server under the Telegram AI-terms gate, so they stay off whatever is set here. Everything else is off until the platform owner turns it on.</Notice>
      {done && <p role="status" className="small up">{done}</p>}
      <Card title="AI task routes" flush>
        <Table caption="AI task routes and their state" rows={d.routes} rowKey={(r) => r.task} preview={null} columns={[
          { key: "a", header: "Agent", render: (r) => <span><span className="strong">{name(r.task)}</span><br /><span className="muted small">{TASK_TEXT[r.task] ?? "An AI task of the platform."}</span><br /><span className="faint xsmall">{words(r.task)}</span></span>, sort: (r) => r.task },
          { key: "s", header: "State", render: (r) => { const [t, tone] = state(r); return <Badge tone={tone}>{t}</Badge>; }, sort: (r) => (r.enabled ? 1 : 0) },
          { key: "m", header: "Model", render: (r) => (r.primary ? <span className="small">{r.primary.model}{r.fallback ? <span className="faint"> · then {r.fallback.model}</span> : null}</span> : <span className="faint small">No model</span>) },
          { key: "b", header: "Allowance", num: true, render: (r) => (r.monthlyBudgetUsd === undefined ? "—" : usd(r.monthlyBudgetUsd)) },
          { key: "x", header: "This month", num: true, render: (r) => { const a = agentOf(r.task); return a ? `${usd(a.monthCommittedUsd)} · ${a.runs} runs` : "—"; } },
          { key: "l", header: "Last request", render: (r) => { const at = lastOf(r.task); return at ? <span className="small">{formatIst(at)}</span> : <span className="faint small" title="Among the 50 most recent AI requests">{recent.isLoading ? "Loading…" : recent.error ? "Could not be read" : "None recently"}</span>; }, sort: (r) => lastOf(r.task) ?? "" },
          { key: "t", header: owner ? "Switch" : "Updated", render: (r) => owner && !TELEGRAM_TASKS.has(r.task) ? <span title={!r.enabled && !r.primary ? "Choose an approved model for it first" : undefined}><Switch checked={r.enabled} disabled={act.isPending || (!r.enabled && !r.primary)} label={`${name(r.task)} on or off`} onChange={(v) => { act.reset(); setAsk({ r, on: v }); }} /></span> : <span className="faint xsmall">{formatIst(r.updatedAt)}</span> },
        ]} />
      </Card>
      <p className="faint small">&quot;Last request&quot; is read from the 50 most recent AI requests. Choosing the model, fallback and escalation of a route is not offered on this page.</p>
      <Dialog open={ask !== null} title={ask ? `Turn ${name(ask.r.task)} ${ask.on ? "on" : "off"}?` : ""} onClose={() => !act.isPending && setAsk(null)}
        actions={<><Button onClick={() => setAsk(null)} disabled={act.isPending}>Cancel</Button><Button variant={ask?.on ? "primary" : "danger"} disabled={act.isPending} onClick={send}>{act.isPending ? "Saving…" : ask?.on ? "Turn on" : "Turn off"}</Button></>}>
        {ask?.on ? (<>
          <CostNote o={o} />
          <p className="small">{name(ask.r.task)} will send requests to {ask.r.primary?.model ?? "its model"}{ask.r.monthlyBudgetUsd !== undefined ? `, within its own allowance of ${usd(ask.r.monthlyBudgetUsd)} a month` : ""}. The model and limits stay as they are.</p>
        </>) : <p className="small">{ask ? name(ask.r.task) : "This agent"} stops sending AI requests. Its model and limits are kept, so it can be turned on again.</p>}
        {act.isError && <Refused e={act.error} />}
      </Dialog>
    </>)}</Region>
  );
}

/* ── models ──────────────────────────────────────────────────────────────── */
function Models({ o, q }: { o: AiOverviewT | undefined; q: ReturnType<typeof useAiOverview> }) {
  const models = useAiModels(true), health = useAiHealth(), act = useAdminAi(), owner = o?.canEdit === true;
  const [view, setView] = useState<"APPROVED" | "UNREVIEWED" | "DISABLED">("APPROVED"), [ask, setAsk] = useState<{ m: AiModelT; to: "APPROVED" | "DISABLED" } | null>(null), [done, setDone] = useState<string | null>(null);
  const hOf = (id: string) => health.data?.models.find((x) => x.modelId === id);
  const count = (a: string): number | null => models.data ? models.data.models.filter((m) => m.approval === a && m.provider === "openrouter").length : null;
  const price = (m: AiModelT) => (m.inputPricePerMTok === null || m.outputPricePerMTok === null ? "No verified price" : `${usd4(m.inputPricePerMTok)} in · ${usd4(m.outputPricePerMTok)} out`);
  const send = () => { if (!ask) return; act.mutate({ path: "models/approval", body: { provider: "openrouter", model: ask.m.modelId, approval: ask.to } }, { onSuccess: () => { setDone(`${ask.m.displayName} is now ${ask.to === "APPROVED" ? "approved" : "disabled"}.`); setAsk(null); } }); };
  return (<>
    <Card title="OpenRouter connection">
      <p className="muted small">The one connection every AI request goes through. TWINS never shows the key, only whether it works.</p>
      <Region q={q} what="the connection">{(d) => { const g = d.gateway; return (
        <KeyValue rows={[
          ["State", <Badge key="s" tone={pick(GW, g.state)[1]}>{pick(GW, g.state)[0]}</Badge>], ["API key", g.credentialVersion !== null ? "Configured (never shown)" : "Not configured"],
          ["Last test", g.lastTestAt ? `${formatIst(g.lastTestAt)} · ${g.lastTestOk ? "passed" : `failed${g.lastErrorCode ? ` (${words(g.lastErrorCode)})` : ""}`}` : "Never"],
          ["Key limit (OpenRouter)", g.key.limitUsd === null ? "No limit reported" : `${usd(g.key.limitUsd)}${g.key.limitReset ? `, resets ${words(g.key.limitReset).toLowerCase()}` : ""} · ${usd(g.key.limitRemainingUsd)} remaining`],
          ["Models listed", g.catalogue.models === null ? "Not refreshed" : `${g.catalogue.models}${g.catalogue.refreshedAt ? ` · ${formatIst(g.catalogue.refreshedAt)}` : ""}`],
        ]} />
      ); }}</Region>
    </Card>
    {done && <p role="status" className="small up">{done}</p>}
    <Card title="Models" flush>
      <div className="card-body stack"><p className="muted small">Approve a model to let an agent use it; disable it to stop its use. Approving never turns an agent on.</p><Chips label="Which models" value={view} onChange={setView} items={[{ id: "APPROVED", label: "Approved", count: models.data?.models.filter((m) => m.approval === "APPROVED").length ?? null }, { id: "UNREVIEWED", label: "Not reviewed", count: count("UNREVIEWED") }, { id: "DISABLED", label: "Disabled", count: count("DISABLED") }]} /></div>
      <Region q={models} what="the models">{(d) => (
        <Table caption="AI models" rows={d.models.filter((m) => m.approval === view && m.provider === "openrouter")} rowKey={(m) => m.modelId} empty={<Empty title={view === "APPROVED" ? "No model is approved" : "No model here"}>{view === "APPROVED" ? "Only approved models can be routed, so no agent can use AI until one is. Approve one under \u201cNot reviewed\u201d." : view === "UNREVIEWED" ? "Every listed model has been reviewed. New models appear here when the OpenRouter list is refreshed." : "No model has been disabled."}</Empty>} columns={[
          { key: "n", header: "Model", render: (m) => <span><span className="strong">{m.displayName}</span><br /><span className="faint xsmall">{m.modelId}</span></span>, sort: (m) => m.displayName },
          { key: "p", header: "Price per 1M tokens", render: (m) => <span className="small">{price(m)}</span> },
          { key: "h", header: "Health (7 days)", render: (m) => { const h = hOf(m.modelId); return h ? <Badge tone={HEALTH[h.state] ?? "off"}>{HEALTH_TEXT[h.state] ?? words(h.state)}</Badge> : <span className="faint small">No evidence yet</span>; } },
          { key: "l", header: "Listed", render: (m) => (m.listed ? "Yes" : <Badge tone="warn">No longer listed</Badge>) },
          { key: "u", header: "Last success", render: (m) => formatIst(m.lastSuccessAt) },
          ...(owner ? [{ key: "a", header: "Change", render: (m: AiModelT) => m.approval === "APPROVED" ? <Button size="sm" variant="danger" disabled={act.isPending} onClick={() => { act.reset(); setAsk({ m, to: "DISABLED" }); }}>Disable</Button> : <Button size="sm" disabled={act.isPending} onClick={() => { act.reset(); setAsk({ m, to: "APPROVED" }); }}>Approve</Button> }] : []),
        ]} />
      )}</Region>
    </Card>
    <Card title="Model health (7 days)" fold flush>
      <div className="card-body"><p className="muted small">How each model answered over the last 7 days: successful, failed and invalid answers, and how long it took.</p></div>
      <Region q={health} what="the model health" isEmpty={(d) => d.models.length === 0} empty={<Empty title="No model has been used yet">Health appears after an agent that is on sends its first request.</Empty>}>{(d) => (
        <Table caption="Model health" rows={d.models} rowKey={(m) => m.modelId} columns={[
          { key: "n", header: "Model", render: (m) => <span className="strong">{m.displayName}</span> },
          { key: "s", header: "Health", render: (m) => <Badge tone={HEALTH[m.state] ?? "off"}>{HEALTH_TEXT[m.state] ?? words(m.state)}</Badge> },
          { key: "a", header: "Attempts", num: true, render: (m) => `${m.ok} ok · ${m.failed} failed · ${m.invalid} invalid` },
          { key: "l", header: "Mean latency", num: true, render: (m) => (m.meanLatencyMs === null ? "—" : `${m.meanLatencyMs} ms`) },
          { key: "f", header: "Last failure", render: (m) => (m.lastFailure ? <span className="small">{AI_CODE[m.lastFailure] ?? words(m.lastFailure)}</span> : "—") },
        ]} />
      )}</Region>
    </Card>
    <Dialog open={ask !== null} title={ask ? `${ask.to === "APPROVED" ? "Approve" : "Disable"} ${ask.m.displayName}?` : ""} onClose={() => !act.isPending && setAsk(null)}
      actions={<><Button onClick={() => setAsk(null)} disabled={act.isPending}>Cancel</Button><Button variant={ask?.to === "DISABLED" ? "danger" : "primary"} disabled={act.isPending} onClick={send}>{act.isPending ? "Saving…" : ask?.to === "APPROVED" ? "Approve" : "Disable"}</Button></>}>
      {ask?.to === "APPROVED" ? (<>
        <CostNote o={o} />
        <p className="small">An approved model can be chosen for an agent. Price: {price(ask.m)}. Approving does not turn any agent on.</p>
      </>) : <p className="small">A disabled model is no longer used. An agent that routes to it stops being able to send requests until another approved model is chosen.</p>}
      {act.isError && <Refused e={act.error} />}
    </Dialog>
  </>);
}

/* ── budget ──────────────────────────────────────────────────────────────── */
function Budget({ q }: { q: ReturnType<typeof useAiOverview> }) {
  return (
    <Region q={q} what="the AI budget">{(o) => { const s = o.spend, p = o.policy, b = o.budget; return (<>
      <Summary label="AI budget at a glance">
        <Fig missing="Not available" label="This month" value={usd(s.monthCommittedUsd)} sub={`of ${usd(b.hardLimitUsd)} · ${dp(s.usedPct, 1) ?? "—"}% used`} source="AI overview (server)" />
        <Fig missing="Not available" label="Remaining" value={usd(s.remainingUsd)} sub="this month" source="AI overview (server)" />
        <Fig missing="Not available" label="Today" value={usd(s.dayCommittedUsd)} sub={`target ${usd(p.dailyTargetUsd)}`} source="AI overview (server)" />
        <Fig missing="Not available" label="This week" value={usd(s.weekCommittedUsd)} sub={`target ${usd(p.weeklyTargetUsd)}`} source="AI overview (server)" />
        <Fig missing="Not available" label="Requests" value={String(s.monthRuns)} sub={s.inFlight ? `${s.inFlight} running` : "this month"} source="AI overview (server)" />
      </Summary>
      <div className="grid grid-2">
        <Card title="Hard stop" aside={<Badge tone={pick(BUDGET, b.state)[1]}>{pick(BUDGET, b.state)[0]}</Badge>}>
          <div className="stack">
            <p className="muted small">The most AI may cost this month. When it is reached the database refuses every further AI request.</p>
            <p>AI stops at <b>{usd(b.hardLimitUsd)}</b> this month ({b.month}){b.overrideUsd !== null ? <>, including a {usd(b.overrideUsd)} override for this month{p.overrideReason ? ` (${p.overrideReason})` : ""}</> : null}.</p>
            <KeyValue rows={[["Monthly budget", usd(p.monthlyTotalUsd)], ["Warning at", `${usd(b.warnUsd)} (${p.warnPct}%)`], ["Critical at", `${usd(b.criticalUsd)} (${p.criticalPct}%)`], ["Hard limit", `${p.hardLimitPct}% of the budget`], ["Per request", `${usd(p.defaultRequestUsd)} · complex ${usd(p.complexRequestUsd)}`], ["Requests at once", String(p.maxConcurrent)], ["Prompt storage", p.dataCollectionDeny ? "Only providers that do not store prompts" : "Any provider"], ["Resets", "On the 1st of each month (UTC)"]]} />
            <p className="faint xsmall">The database checks this budget before every AI request. Changing the budget figures is not offered on this page (policy version {p.version}).</p>
          </div>
        </Card>
        <AiSwitch o={o} />
      </div>
      <AgentBudgets o={o} />
      <History />
    </>); }}</Region>
  );
}

function AiSwitch({ o }: { o: AiOverviewT }) {
  const gw = useAiGateway(), p = o.policy, [open, setOpen] = useState(false), [reason, setReason] = useState(""), [done, setDone] = useState<string | null>(null);
  const pausing = !p.paused, ok = !pausing || reason.trim().length >= 3;
  const send = () => gw.mutate({ path: "pause", body: pausing ? { version: p.version, paused: true, reason: reason.trim() } : { version: p.version, paused: false } }, { onSuccess: () => { setDone(pausing ? "AI is paused." : "AI is on again, within the budget."); setReason(""); setOpen(false); } });
  return (
    <Card title="AI switch" aside={<Badge tone={p.paused ? "bad" : "ok"}>{p.paused ? "Paused" : "On"}</Badge>}>
      <div className="stack">
        <p className="small">{p.paused ? <>Paused since {formatIst(p.pausedAt)}{p.pausedReason ? `: ${p.pausedReason}` : ""}. No AI request is sent.</> : "AI requests are allowed within the budget."}</p>
        <p className="faint small">Pausing stops every AI request at once, inside the database. Research, risk, sizing, approval and paper trading are not affected.</p>
        {done && <p role="status" className="small up">{done}</p>}
        {o.canEdit && <div><Button variant={pausing ? "danger" : "primary"} onClick={() => { gw.reset(); setDone(null); setOpen(true); }}>{pausing ? "Pause AI" : "Resume AI"}</Button></div>}
      </div>
      <Dialog open={open} title={pausing ? "Pause all AI?" : "Resume AI?"} onClose={() => !gw.isPending && setOpen(false)}
        actions={<><Button onClick={() => setOpen(false)} disabled={gw.isPending}>Cancel</Button><Button variant={pausing ? "danger" : "primary"} disabled={!ok || gw.isPending} onClick={send}>{gw.isPending ? "Saving…" : pausing ? "Pause AI" : "Resume AI"}</Button></>}>
        {pausing ? (<>
          <p className="small">Every AI request stops at once until AI is resumed.</p>
          <TextField id="ai-pause-reason" label="Reason (at least 3 characters)" value={reason} maxLength={300} onChange={(e) => setReason(e.target.value)} />
        </>) : (<>
          <CostNote o={o} />
          <p className="small">Agents that are on start sending requests again.</p>
        </>)}
        {gw.isError && <Refused e={gw.error} />}
      </Dialog>
    </Card>
  );
}

function AgentBudgets({ o }: { o: AiOverviewT }) {
  const q = useAiAgentBudgets(), reg = useAiAgents(), gw = useAiGateway(), [ask, setAsk] = useState<{ agent: string; label: string; enabled: boolean; monthlyBudgetUsd: number | null } | null>(null), [done, setDone] = useState<string | null>(null);
  const send = () => { if (!ask) return; gw.mutate({ path: "agent-budgets", body: { agent: ask.agent, enabled: ask.enabled, monthlyBudgetUsd: ask.monthlyBudgetUsd } }, { onSuccess: () => { setDone(`${ask.label} ${ask.enabled ? "may use AI" : "may no longer use AI"}.`); setAsk(null); } }); };
  return (
    <Card title="Agent budgets" flush>
      <div className="card-body"><p className="faint small">Whether each module may use AI at all, and its own monthly cap. An agent switched off here is refused by the database, whatever its route says.</p>{done && <p role="status" className="small up">{done}</p>}</div>
      <Region q={q} what="the agent budgets" isEmpty={(d) => d.agents.length === 0} empty={<Empty title="No agent budget is registered">A module appears here once the server registers it as an AI user. Until then it is refused.</Empty>}>{(d) => (
        <Table caption="Agent budgets" rows={d.agents} rowKey={(a) => a.agent} preview={null} columns={[
          { key: "a", header: "Agent", render: (a) => { const tasks = (reg.data?.agents ?? []).filter((x) => x.id === a.agent).map((x) => TASK_TEXT[x.task]).filter((x): x is string => !!x); return <span><span className="strong">{a.label}</span>{tasks.length ? <><br /><span className="muted small">{tasks.join(" ")}</span></> : null}<br /><span className="faint xsmall">{a.agent}{a.updatedAt ? ` · changed ${formatIst(a.updatedAt)}` : ""}</span></span>; } },
          { key: "e", header: "May use AI", render: (a) => (d.canEdit ? <Switch checked={a.enabled} disabled={gw.isPending} label={`${a.label} may use AI`} onChange={(v) => { gw.reset(); setAsk({ agent: a.agent, label: a.label, enabled: v, monthlyBudgetUsd: a.monthlyBudgetUsd }); }} /> : <Badge tone={a.enabled ? "ok" : "off"}>{a.enabled ? "Allowed" : "Not allowed"}</Badge>) },
          { key: "c", header: "Monthly cap", num: true, render: (a) => (a.monthlyBudgetUsd === null ? "Shared budget" : usd(a.monthlyBudgetUsd)) },
          { key: "m", header: "This month", num: true, render: (a) => `${usd(a.monthCommittedUsd)} · ${a.runs} runs` },
        ]} />
      )}</Region>
      <Dialog open={ask !== null} title={ask ? `${ask.enabled ? "Allow" : "Stop"} ${ask.label}${ask.enabled ? " to use AI" : " using AI"}?` : ""} onClose={() => !gw.isPending && setAsk(null)}
        actions={<><Button onClick={() => setAsk(null)} disabled={gw.isPending}>Cancel</Button><Button variant={ask?.enabled ? "primary" : "danger"} disabled={gw.isPending} onClick={send}>{gw.isPending ? "Saving…" : ask?.enabled ? "Allow" : "Stop"}</Button></>}>
        {ask?.enabled ? (<><CostNote o={o} /><p className="small">Its cap stays {ask.monthlyBudgetUsd === null ? "the shared budget" : usd(ask.monthlyBudgetUsd)} a month. Its route must also be on for it to send requests.</p></>) : <p className="small">The database refuses its AI requests from now on. Its cap is kept.</p>}
        {gw.isError && <Refused e={gw.error} />}
      </Dialog>
    </Card>
  );
}

function History() {
  const q = useAiHistory();
  return (
    <Card title="Spend by month" fold flush>
      <div className="card-body"><p className="muted small">The AI spend recorded for each month: committed, confirmed by OpenRouter, estimated and uncertain.</p></div>
      <Region q={q} what="the budget history" isEmpty={(d) => d.months.length === 0} empty={<Empty title="No month recorded yet">A month appears after the first AI request in it.</Empty>}>{(d) => (<>
        <Table caption="AI spend by month" rows={d.months} rowKey={(m) => m.month} columns={[
          { key: "m", header: "Month", render: (m) => <span className="strong">{m.month}</span>, sort: (m) => m.month },
          { key: "c", header: "Committed", num: true, render: (m) => usd(m.committedUsd) }, { key: "a", header: "Actual", num: true, render: (m) => usd(m.actualUsd) },
          { key: "e", header: "Estimated", num: true, render: (m) => usd(m.estimatedUsd) }, { key: "u", header: "Uncertain", num: true, render: (m) => usd(m.uncertainUsd) }, { key: "r", header: "Requests", num: true, render: (m) => m.runs },
        ]} />
        <div className="card-body"><p className="faint xsmall">{d.note}</p></div>
      </>)}</Region>
    </Card>
  );
}

/* ── spend ───────────────────────────────────────────────────────────────── */
function Spend({ o }: { o: AiOverviewT | undefined }) {
  return (<>
    {o && <Summary label="AI spend this month">
      <Fig missing="Not available" label="Actual" value={usd4(o.spend.monthActualUsd)} sub="Reported by OpenRouter" source="AI overview (server)" />
      <Fig missing="Not available" label="Estimated" value={usd4(o.spend.monthEstimatedUsd)} sub="Never shown as actual" source="AI overview (server)" />
      <Fig missing="Not available" label="Uncertain" value={usd4(o.spend.monthUncertainUsd)} sub="Worst case kept" source="AI overview (server)" />
      <Fig missing="Not available" label="Reserved now" value={usd4(o.spend.reservedUsd)} sub={`${o.spend.inFlight} in flight`} source="AI overview (server)" />
    </Summary>}
    {o && <Estimated o={o} />}
    <Reservations />
    <Ledger />
    <Requests />
  </>);
}

function Estimated({ o }: { o: AiOverviewT }) {
  const gw = useAiGateway(), [open, setOpen] = useState(false), [done, setDone] = useState<string | null>(null);
  const send = () => gw.mutate({ path: "reconcile", body: {} }, { onSuccess: (r) => { setDone(r.checked ? `Checked ${r.checked}: ${r.reconciled ?? 0} updated to actual${r.pending ? `, ${r.pending} not available yet` : ""}${r.failed ? `, ${r.failed} failed` : ""}.` : "Nothing to check: every cost is already actual."); setOpen(false); } });
  return (
    <Card title="Estimated costs">
      <div className="stack">
        <p className="small">When OpenRouter did not report a cost with its answer, TWINS counts an estimate ({usd4(o.spend.monthEstimatedUsd)} this month). Checking asks OpenRouter for the actual figure and replaces the estimate.</p>
        {done && <p role="status" className="small up">{done}</p>}
        {o.canEdit && <div><Button disabled={o.gateway.state !== "READY"} onClick={() => { gw.reset(); setDone(null); setOpen(true); }}>Check with OpenRouter</Button></div>}
      </div>
      <Dialog open={open} title="Check estimated costs with OpenRouter?" onClose={() => !gw.isPending && setOpen(false)}
        actions={<><Button onClick={() => setOpen(false)} disabled={gw.isPending}>Cancel</Button><Button variant="primary" disabled={gw.isPending} onClick={send}>{gw.isPending ? "Checking…" : "Check"}</Button></>}>
        <p className="small">TWINS reads OpenRouter&apos;s record of each estimated request. No AI request is made and nothing is charged; only the recorded cost changes.</p>
        {gw.isError && <Refused e={gw.error} />}
      </Dialog>
    </Card>
  );
}

const kindName = (k: string) => (k === "NEWS" ? "Apify" : "AI");
const atStake = (i: UncertainItemT): number | null => (i.category === "AI_UNCERTAIN_COST" ? i.uncertainUsd : i.reservedUsd);
function Reservations() {
  const b = useOpsBudgets(), q = useOpsReservations(), [open, setOpen] = useState<UncertainItemT | null>(null);
  return (<>
    <Card title="AI and Apify spend (operations)" fold>
      <p className="muted small">The same month's spend as the operations view counts it, with Apify (news collection) beside AI.</p>
      <Region q={b} what="the operations spend">{(d) => { const ai = d.ai.data ?? null; return (
        <KeyValue rows={[["AI committed (month)", usd4(ai?.["platformMonthUsd"])], ["AI actual", usd4(ai?.["platformActualMonthUsd"])], ["AI estimated", usd4(ai?.["platformEstimatedMonthUsd"])], ["AI uncertain", usd4(ai?.["platformUncertainMonthUsd"])], ["AI still reserved", usd4(ai?.["platformReservedMonthUsd"])], ["Apify actual (month)", usd4(d.news.data?.actualUsd)], ["Apify reserved (month)", usd4(d.news.data?.reservedUsd)]]} />
      ); }}</Region>
    </Card>
    <Card title="Uncertain reservations" aside={q.data ? <Freshness at={q.data.asOf} staleAfterSec={300} /> : undefined} flush>
      <div className="card-body"><p className="faint small">Each item stays counted at its worst case until an administrator records provider evidence. An Apify run with a recorded provider run id is never released as not started.</p></div>
      <Region q={q} what="the reservations" isEmpty={(d) => d.items.length === 0} empty={<Empty title="Nothing is uncertain">Every AI and Apify reservation is settled or released.</Empty>}>{(d) => (
        <Table caption="Uncertain AI and Apify reservations" rows={d.items} rowKey={(r) => `${r.kind}-${r.runId}`} columns={[
          { key: "k", header: "Kind", render: (r) => <span><span className="strong">{kindName(r.kind)}</span><br /><span className="faint xsmall">{category(r.category)}</span></span> },
          { key: "a", header: "Since", render: (r) => formatIst(r.createdAt), sort: (r) => r.createdAt },
          { key: "s", header: "At stake", num: true, render: (r) => usd4(atStake(r)) },
          { key: "e", header: "Evidence on record", render: (r) => <span className="small">{r.kind === "AI" ? `${r.model ?? "model unknown"} · ${r.attempts.map((x) => `${words(x.outcome ?? "unknown")}${x.code ? ` (${x.code})` : ""}`).join(", ") || "no attempt"}` : `${r.sourceId ?? "source unknown"} · provider run ${r.externalRunRecorded ? "recorded" : "not recorded"}`}</span> },
          { key: "x", header: "Reconcile", render: (r) => <Button size="sm" onClick={() => setOpen(r)} aria-label={`Reconcile ${kindName(r.kind)} reservation from ${formatIst(r.createdAt)}`}>Reconcile</Button> },
        ]} />
      )}</Region>
    </Card>
    {open && <ReconcileDialog key={`${open.kind}-${open.runId}`} item={open} onClose={() => setOpen(null)} />}
  </>);
}

type Decision = "SETTLE_ACTUAL" | "RELEASE_NOT_STARTED" | "CONFIRM_NOT_BILLED" | "ESCALATE";
type Evidence = "PROVIDER_USAGE_REPORT" | "PROVIDER_INVOICE" | "PROVIDER_RUN_USAGE" | "PROVIDER_CONFIRMED_NOT_STARTED" | "PROVIDER_CONFIRMED_NOT_BILLED" | "NONE";
const DECISIONS: Record<string, Decision[]> = { AI_UNCERTAIN_COST: ["SETTLE_ACTUAL", "CONFIRM_NOT_BILLED", "ESCALATE"], AI_UNSETTLED: ["SETTLE_ACTUAL", "RELEASE_NOT_STARTED", "ESCALATE"], NEWS_START_UNCERTAIN: ["SETTLE_ACTUAL", "RELEASE_NOT_STARTED", "ESCALATE"], NEWS_RUN_UNSETTLED: ["SETTLE_ACTUAL", "ESCALATE"] };
const EVIDENCE: Record<Decision, Evidence[]> = { SETTLE_ACTUAL: ["PROVIDER_USAGE_REPORT", "PROVIDER_INVOICE", "PROVIDER_RUN_USAGE"], RELEASE_NOT_STARTED: ["PROVIDER_CONFIRMED_NOT_STARTED", "PROVIDER_CONFIRMED_NOT_BILLED"], CONFIRM_NOT_BILLED: ["PROVIDER_CONFIRMED_NOT_BILLED"], ESCALATE: ["NONE", "PROVIDER_USAGE_REPORT", "PROVIDER_INVOICE", "PROVIDER_RUN_USAGE"] };
const DECISION_TEXT: Record<Decision, string> = { SETTLE_ACTUAL: "Settle on the provider-reported cost", RELEASE_NOT_STARTED: "Release: the provider confirms it never started or was never billed", CONFIRM_NOT_BILLED: "Confirm the uncertain attempt was not billed", ESCALATE: "Escalate: record the case and change nothing" };
const AMOUNT = /^(0|[1-9][0-9]{0,5})(\.[0-9]{1,6})?$/, REF = /^[A-Za-z0-9_.:/#-]{4,120}$/;

/** The evidenced reconciliation: a decision, provider evidence, a reason and a typed RECONCILE. One idempotency key per decision attempt (re-sent on a retry); the database checks every rule, including the amount bound. */
function ReconcileDialog({ item, onClose }: { item: UncertainItemT; onClose: () => void }) {
  const choices = DECISIONS[item.category] ?? ["ESCALATE"], m = useReconcile(), key = useRef(attemptKey());
  const [decision, setDecision] = useState<Decision>(choices[choices.length - 1] ?? "ESCALATE"), [evidence, setEvidence] = useState<Evidence>(EVIDENCE[decision][0] ?? "NONE");
  const [ref, setRef] = useState(""), [amount, setAmount] = useState(""), [reason, setReason] = useState(""), [typed, setTyped] = useState("");
  const choose = (d: Decision) => { setDecision(d); setEvidence(EVIDENCE[d][0] ?? "NONE"); key.current = attemptKey(); m.reset(); };
  const problems = [
    decision === "SETTLE_ACTUAL" && !AMOUNT.test(amount) ? "Enter the provider-reported amount in USD (a plain number such as 0.0123)." : null,
    evidence !== "NONE" && !REF.test(ref) ? "Enter the evidence reference (4 to 120 characters: letters, digits and . : / # _ -)." : null,
    reason.trim().length < 10 ? "Give a reason of at least 10 characters." : null,
    typed !== "RECONCILE" ? "Type RECONCILE to confirm." : null,
  ].filter((x): x is string => x !== null);
  const code = m.error?.reasons?.[0] ?? m.error?.code ?? "";
  const send = () => { if (problems.length || m.isPending) return; m.mutate({ kind: item.kind, runId: item.runId, decision, ...(decision === "SETTLE_ACTUAL" ? { amountUsd: Number(amount) } : {}), evidenceKind: evidence, evidenceRef: evidence === "NONE" ? "none" : ref, reason: reason.trim(), idempotencyKey: key.current, confirm: "RECONCILE" }); };
  return (
    <Dialog open title={`Reconcile ${kindName(item.kind)} reservation`} onClose={() => !m.isPending && onClose()}
      actions={m.isSuccess ? <Button onClick={onClose}>Close</Button> : <><Button onClick={onClose} disabled={m.isPending}>Cancel</Button><Button variant="primary" disabled={problems.length > 0 || m.isPending} onClick={send} aria-describedby="rec-problems">{m.isPending ? "Recording…" : "Record decision"}</Button></>}>
      {m.isSuccess ? <p role="status" className="small"><b>{m.data.result === "RECORDED" ? "Recorded." : "Already recorded by the same request."}</b> The decision is in the append-only ledger and the audit trail.</p> : (
        <div className="stack">
          <p className="small">{category(item.category)} · at stake <b>{usd4(atStake(item))}</b> · since {formatIst(item.createdAt)}{item.externalRunRecorded ? " · a provider run id was recorded" : ""}.</p>
          <fieldset className="stack"><legend className="label">Decision</legend>{choices.map((c) => <label key={c} className="check"><input type="radio" name="rec-decision" checked={decision === c} onChange={() => choose(c)} />{DECISION_TEXT[c]}</label>)}</fieldset>
          <SelectField id="rec-kind" label="Evidence kind" value={evidence} onChange={(e) => setEvidence(e.target.value as Evidence)} options={EVIDENCE[decision].map((k) => ({ value: k, label: words(k) }))} />
          {evidence !== "NONE" && <TextField id="rec-ref" label="Evidence reference (provider run id, invoice number or usage report)" value={ref} maxLength={120} autoComplete="off" spellCheck={false} onChange={(e) => setRef(e.target.value.trim())} />}
          {decision === "SETTLE_ACTUAL" && <TextField id="rec-amt" label={`Provider-reported amount (USD), at most ${usd4(atStake(item))}`} inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value.trim())} />}
          <TextArea id="rec-reason" label="Reason (10 to 500 characters, kept in the ledger)" value={reason} maxLength={500} rows={3} onChange={(e) => setReason(e.target.value)} />
          <TextField id="rec-typed" label="Type RECONCILE to confirm" value={typed} autoComplete="off" onChange={(e) => setTyped(e.target.value)} />
          {problems.length > 0 && <ul id="rec-problems" className="faint xsmall">{problems.map((p) => <li key={p}>{p}</li>)}</ul>}
          {m.isError && <Notice tone="bad" title="Not recorded."><span role="alert">{RECONCILE_REFUSAL[code] ?? "The request could not be completed; nothing was changed."}</span></Notice>}
        </div>
      )}
    </Dialog>
  );
}

function Ledger() {
  const q = useOpsReconciliations();
  return (
    <Card title="Reconciliation ledger" fold flush>
      <div className="card-body"><p className="muted small">Every reconciliation decision ever recorded, with its evidence and reason. Entries are never changed or removed.</p></div>
      <Region q={q} what="the ledger" isEmpty={(d) => d.items.length === 0} empty={<Empty title="No reconciliation has been recorded">A decision appears here after an uncertain reservation is reconciled above.</Empty>}>{(d) => (
        <Table caption="Reconciliation decisions (append-only)" rows={d.items} rowKey={(x) => x.id} columns={[
          { key: "t", header: "When", render: (x) => formatIst(x.createdAt), sort: (x) => x.createdAt },
          { key: "k", header: "Kind", render: (x) => <span><span className="strong">{kindName(x.kind)}</span><br /><span className="faint xsmall">{category(x.category)}</span></span> },
          { key: "d", header: "Decision", render: (x) => DECISION_TEXT[x.decision as Decision] ?? words(x.decision) },
          { key: "a", header: "Amount", num: true, render: (x) => (x.amountUsd === null ? "—" : usd4(x.amountUsd)) },
          { key: "e", header: "Evidence", render: (x) => <span className="small">{words(x.evidenceKind)} · <code>{x.evidenceRef}</code></span> },
          { key: "r", header: "Reason", render: (x) => <span className="small">{x.reason}</span> },
        ]} />
      )}</Region>
    </Card>
  );
}

function Requests() {
  const [failures, setFailures] = useState<"all" | "err">("all"), q = useAiRequests(failures === "err");
  return (
    <Card title="Recent AI requests" aside={<Chips label="Which requests" value={failures} onChange={setFailures} items={[{ id: "all", label: "All" }, { id: "err", label: "Errors" }]} />} flush>
      <div className="card-body"><p className="muted small">The 50 most recent requests agents sent: which model answered, whether it worked, and what it cost.</p></div>
      <Region q={q} what="the AI requests" isEmpty={(d) => d.requests.length === 0} empty={<Empty title={failures === "err" ? "No failed request" : "No AI request yet"}>{failures === "err" ? "Every recent request was answered." : "Requests appear once an agent is switched on, has an approved model and AI is not paused."}</Empty>}>{(d) => (
        <Table caption="Recent AI requests" rows={d.requests} rowKey={(r) => `${r.runId ?? r.occurredAt}-${r.model}-${r.routeRole}-${r.attempt}-${r.outcome}`} columns={[
          { key: "t", header: "When", render: (r) => formatIst(r.occurredAt), sort: (r) => r.occurredAt },
          { key: "a", header: "Task", render: (r) => <span>{words(r.task)}{r.agent ? <span className="faint xsmall"> · {r.agent}</span> : null}</span> },
          { key: "m", header: "Model", render: (r) => <span className="small">{r.actualModel ?? r.model}{r.routeRole !== "PRIMARY" ? ` (${words(r.routeRole).toLowerCase()})` : ""}</span> },
          { key: "o", header: "Result", render: (r) => (r.outcome === "OK" ? <Badge tone="ok">OK</Badge> : <Badge tone={r.outcome === "BUDGET_BLOCKED" ? "warn" : "bad"} title={AI_CODE[r.failureClass ?? ""]}>{words(r.failureClass ?? r.outcome)}</Badge>) },
          { key: "c", header: "Cost", num: true, render: (r) => (r.providerCostUsd !== null ? usd4(r.providerCostUsd) : `${usd4(r.costUsd)} est.`) },
          { key: "l", header: "Time", num: true, render: (r) => `${r.latencyMs} ms` },
        ]} />
      )}</Region>
    </Card>
  );
}
