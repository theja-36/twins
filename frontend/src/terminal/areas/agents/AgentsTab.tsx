"use client";
/**
 * Agents tab: every agent registry TWINS has, each with its real kind and state. Deterministic research agents (the only ones that produce decision evidence) come from the research
 * registry; LLM agents and AI task routes from the AI governance relay; Integration Experts from the experts relay. Nothing here claims a run, a source or a state the server did not report.
 */
import Link from "next/link";
import { useMemo, useState } from "react";
import { AI_CODE, useAiAgentBudgets, useAiAgentRun, useAiAgents, useAiRequests, useAiRoutes } from "@/api/aiHooks";
import type { AiOverviewT, AiRequestsT } from "@/api/aiTypes";
import { useAgentRegistry } from "@/api/researchHooks";
import { useAdminExperts } from "@/api/expertHooks";
import { formatIst } from "@/lib/format";
import { Async, Badge, Button, Callout, DataTable, EmptyState, Freshness, Metric, Metrics, Panel, SelectField } from "@/ds/components";
import { AiErr, OnOff, cents, money, say } from "./parts";

/** The two Telegram-sourced tasks: the server refuses to route or enable them (Telegram AI gate), so they can never run. */
const TELEGRAM_TASKS = new Set(["TELEGRAM_EXTRACTION", "SIGNAL_CLASSIFICATION"]);
const SOURCE: Record<string, string> = { text: "Text pasted by an administrator", news: "News evidence (never Telegram-sourced)", research: "Stored research packages", outcome: "One closed paper trade" };
const at = (ms: number) => (ms ? new Date(ms).toISOString() : null);

export function AgentsTab({ o }: { o: AiOverviewT }) {
  const reg = useAgentRegistry(), llm = useAiAgents(), routes = useAiRoutes(true), rq = useAiRequests(false), experts = useAdminExperts(), budgets = useAiAgentBudgets();
  const routeOf = useMemo(() => new Map((routes.data?.routes ?? []).map((r) => [r.task, r] as const)), [routes.data]);
  const spendOf = useMemo(() => new Map(o.agents.map((a) => [a.task, a] as const)), [o.agents]);
  const budgetOf = useMemo(() => new Map((budgets.data?.agents ?? []).map((a) => [a.agent, a] as const)), [budgets.data]);
  /** The most recent request per agent id, from the 50 most recent requests only. */
  const lastOf = useMemo(() => { const m = new Map<string, AiRequestsT["requests"][number]>(); for (const r of rq.data?.requests ?? []) { const k = r.agent ?? r.task; const p = m.get(k); if (!p || p.occurredAt < r.occurredAt) m.set(k, r); } return m; }, [rq.data]);
  const enabled = routes.data ? routes.data.routes.filter((r) => r.enabled).length : null;
  const agentTasks = new Set((llm.data?.agents ?? []).map((a) => a.task));
  const orphan = (routes.data?.routes ?? []).filter((r) => !agentTasks.has(r.task));
  const reqd = reg.data?.agents.filter((a) => a.required).length ?? 0, adv = reg.data?.agents.filter((a) => a.advisoryOnly).length ?? 0;
  const ex = experts.data?.agents ?? [];
  return (
    <>
      <Metrics label="Agents at a glance">
        <Metric label="Deterministic research agents" source="Research agent registry (/research/agents)" value={reg.data ? String(reg.data.agents.length) : null} sub={reg.data ? `${reqd} required · ${adv} advisory only` : undefined} missingReason={reg.isLoading ? "Loading" : "Registry not loaded"} />
        <Metric label="LLM agents" source="AI agent registry (/admin/ai/agents)" value={llm.data ? String(llm.data.agents.length) : null} sub="Advisory output only, never a trade" missingReason={llm.isLoading ? "Loading" : "Registry not loaded"} />
        <Metric label="AI task routes on" source="AI task routes (/admin/ai/routes)" value={routes.data && enabled !== null ? `${enabled} of ${routes.data.routes.length}` : null} sub={enabled === 0 ? "Every LLM run is refused until a route is on" : "A route needs an approved model and budget"} missingReason={routes.isLoading ? "Loading" : "Routes not loaded"} />
        <Metric label="AI requests this month" source="AI overview (/admin/ai/overview)" value={String(o.spend.monthRuns)} sub={`${money(o.spend.monthCommittedUsd)} committed`} />
        <Metric label="Integration Experts" source="Experts (/admin/experts)" value={experts.data ? String(ex.length) : null} sub={experts.data ? `${ex.filter((e) => e.availability === "AVAILABLE").length} available · ${ex.filter((e) => e.availability === "NOT_IMPLEMENTED").length} not implemented` : undefined} missingReason={experts.isLoading ? "Loading" : "Experts not loaded"} />
      </Metrics>
      <Callout>No language model is in the trading path. Validation, risk, sizing, approval and paper orders are deterministic. An LLM agent runs only when an administrator asks, its route is on, its model is approved and the budget allows it; its answer is labelled AI_DERIVED and is advisory.</Callout>

      <Panel title="Deterministic research agents" meta={<Freshness at={at(reg.dataUpdatedAt)} staleAfterSec={3600} />} actions={<Link className="ds-btn ds-btn-sm ds-btn-ghost" href="/research">Research results</Link>} flush>
        <Async q={reg} isEmpty={(d) => d.agents.length === 0} empty={<EmptyState title="No research agent is registered" />}>{(d) => (
          <>
            <DataTable caption="Deterministic research agents" rows={d.agents} rowKey={(a) => a.agentId} columns={[
              { key: "n", header: "Agent", render: (a) => <><div className="ds-strong">{a.name}</div><div className="ds-muted ds-mono ds-xsmall">{a.agentId} · {a.version}</div></>, sort: (a) => a.name },
              { key: "k", header: "Kind", render: () => <Badge tone="info">Deterministic</Badge> },
              { key: "r", header: "Role", render: (a) => <span className="ds-muted ds-small">{a.role ? say(a.role) : a.supplementsRoles.length ? `Supplements ${a.supplementsRoles.map(say).join(", ")}` : "No spec role"}</span> },
              { key: "q", header: "Status in synthesis", render: (a) => a.advisoryOnly ? <Badge tone="warn">Advisory only</Badge> : a.required ? <Badge tone="ok">Required</Badge> : <Badge>Optional</Badge>, sort: (a) => (a.required ? 0 : a.advisoryOnly ? 2 : 1) },
              { key: "b", header: "Can block", render: (a) => (a.canBlock ? "Yes" : "No") },
              { key: "w", header: "Weight", num: true, render: (a) => a.weight, sort: (a) => a.weight },
              { key: "i", header: "Inputs", render: (a) => <span className="ds-muted ds-xsmall">{[...a.requiredInputs, ...a.optionalInputs.map((x) => `${x} (optional)`)].join(", ") || "—"}</span> },
            ]} />
            <p className="ds-muted ds-small">{d.note} Run state, last run and data-source availability are not reported by this registry: each research package records every agent&rsquo;s result, and an agent without a source reports UNAVAILABLE rather than a pass.</p>
          </>
        )}</Async>
      </Panel>

      <Panel title="LLM agents (OpenRouter)" meta={<Freshness at={at(llm.dataUpdatedAt)} staleAfterSec={3600} />} flush>
        <Async q={llm} isEmpty={(d) => d.agents.length === 0} empty={<EmptyState title="No LLM agent is registered" />}>{(d) => (
          <DataTable caption="LLM agents and their routes" rows={d.agents} rowKey={(a) => a.id} columns={[
            { key: "n", header: "Agent", render: (a) => <><div className="ds-strong">{a.label}</div><div className="ds-muted ds-mono ds-xsmall">{a.id} · {a.task}</div></>, sort: (a) => a.label },
            { key: "k", header: "Kind", render: () => <Badge tone="warn">LLM</Badge> },
            { key: "s", header: "Reads", render: (a) => <span className="ds-muted ds-small">{SOURCE[a.source] ?? a.source}</span> },
            { key: "r", header: "Route", render: (a) => { const r = routeOf.get(a.task); return TELEGRAM_TASKS.has(a.task) ? <span data-testid={`llm-route-${a.id}`}><Badge tone="bad">Blocked: Telegram AI gate</Badge></span> : r ? <span data-testid={`llm-route-${a.id}`}><OnOff on={r.enabled} /> <span className="ds-muted ds-xsmall">{r.primary?.model ?? "no model"}</span></span> : <span className="ds-muted">Not loaded</span>; } },
            { key: "b", header: "May use AI", render: (a) => { const b = budgetOf.get(a.id); return b ? <><OnOff on={b.enabled} onText="Yes" offText="Switched off" />{b.monthlyBudgetUsd !== null && <span className="ds-muted ds-xsmall"> cap {money(b.monthlyBudgetUsd)}</span>}</> : <span className="ds-muted">—</span>; } },
            { key: "m", header: "This month", num: true, render: (a) => { const s = spendOf.get(a.task); return s ? <>{s.runs} · {cents(s.monthCommittedUsd)}</> : "—"; } },
            { key: "l", header: "Last request", render: (a) => { const r = lastOf.get(a.id); return r ? <span className="ds-status"><Badge tone={r.outcome === "OK" ? "ok" : r.outcome === "BUDGET_BLOCKED" ? "warn" : "bad"}>{r.outcome === "OK" ? "OK" : say(r.failureClass ?? r.outcome)}</Badge><span className="ds-muted ds-xsmall">{formatIst(r.occurredAt)}</span></span> : <span className="ds-muted ds-small">None in the last 50 requests</span>; } },
          ]} />
        )}</Async>
      </Panel>

      {orphan.length > 0 && (
        <Panel title="AI task routes without a TWINS agent" flush>
          <DataTable caption="AI task routes that no TWINS agent uses" rows={orphan} rowKey={(r) => r.task} columns={[
            { key: "t", header: "Task", render: (r) => <span className="ds-mono">{r.task}</span>, sort: (r) => r.task },
            { key: "s", header: "Route", render: (r) => <OnOff on={r.enabled} /> },
            { key: "u", header: "Reached from", render: (r) => <span className="ds-muted ds-small">{r.task === "INTEGRATION_DIAGNOSIS" ? "Integration Experts (diagnosis)" : "The AI workspace only: no TWINS agent calls it"}</span> },
          ]} />
        </Panel>
      )}

      <Panel title="Integration Experts" meta={experts.data ? <span className="ds-status">Diagnosis route <OnOff on={experts.data.route?.enabled === true} /></span> : null} actions={<Link className="ds-btn ds-btn-sm ds-btn-ghost" href="/admin/experts">Manage experts</Link>} flush>
        <Async q={experts} isEmpty={(d) => d.agents.length === 0} empty={<EmptyState title="No expert is registered" />}>{(d) => { const use = new Map(d.usage.map((u) => [u.agentId, u] as const)); return (
          <DataTable caption="Integration Experts" rows={d.agents} rowKey={(e) => e.id} columns={[
            { key: "n", header: "Expert", render: (e) => <><div className="ds-strong">{e.name}</div><div className="ds-muted ds-mono ds-xsmall">{e.id}{e.providerId ? ` · ${e.providerId}` : ""}</div></>, sort: (e) => e.name },
            { key: "k", header: "Kind", render: () => <Badge tone="warn">LLM over read-only tools</Badge> },
            { key: "a", header: "Availability", render: (e) => e.availability === "AVAILABLE" ? <Badge tone="ok">Available</Badge> : <><Badge tone="off">Not implemented</Badge>{e.unavailableReason && <div className="ds-muted ds-xsmall">{e.unavailableReason}</div>}</> },
            { key: "e", header: "Enabled", render: (e) => <OnOff on={e.enabled} /> },
            { key: "d", header: "Diagnoses", num: true, render: (e) => use.get(e.id)?.diagnoses ?? 0 },
          ]} />); }}</Async>
      </Panel>

      <TryAgent />
    </>
  );
}

/** The classic "Try an agent": text in, a labelled AI proposal out (with the TWINS parser's reading for Telegram). Never a trade. Same request body as the classic screen. */
function TryAgent() {
  const run = useAiAgentRun(), [agent, setAgent] = useState("telegram-extraction"), [text, setText] = useState("");
  const r = run.data, accepted = r ? (r.run.quality?.accepted === "ESCALATION" && r.escalation ? r.escalation : r.run) : null;
  return (
    <Panel title="Try an agent">
      <form className="ds-grid" data-testid="ai-try" onSubmit={(e) => { e.preventDefault(); run.mutate({ agent, idempotencyKey: `try-${Date.now()}`, text }); }}>
        <SelectField id="ai-try-agent" label="Agent" value={agent} onChange={(e) => setAgent(e.target.value)} options={[{ value: "telegram-extraction", label: "Telegram extraction" }, { value: "signal-classification", label: "Signal classification" }, { value: "admin-assistant", label: "Admin assistant" }]} />
        <div className="ds-field"><label className="ds-label" htmlFor="ai-try-text">Text</label><textarea id="ai-try-text" className="ds-textarea" rows={3} maxLength={1600} value={text} onChange={(e) => setText(e.target.value)} /></div>
        <div><Button type="submit" disabled={run.isPending || text.trim().length < 3}>{run.isPending ? "Running…" : "Run"}</Button></div>
        <p className="ds-muted ds-xsmall">The server refuses a run whose route is off, whose model is not approved, or whose budget is reached, and records why. Telegram-sourced agents are refused by the Telegram AI gate.</p>
        {run.isError && <AiErr e={run.error} />}
        {r && accepted && <div className="ds-grid" data-testid="ai-try-result" role="status">
          <p className="ds-small"><Badge>AI_DERIVED · advisory</Badge> {accepted.status === "SUCCEEDED" ? <>by {accepted.model}{r.escalation ? " (escalated)" : ""}</> : <strong>{AI_CODE[accepted.errorCode ?? ""] ?? say(accepted.errorCode ?? accepted.status)}</strong>}</p>
          {accepted.output && <pre className="ds-mono ds-xsmall">{JSON.stringify(Object.fromEntries(Object.entries(accepted.output).filter(([k]) => !k.startsWith("_"))), null, 1)}</pre>}
          {r.deterministic && <p className="ds-xsmall">TWINS parser: <strong>{String(r.deterministic["kind"])}</strong>{r.agreement && <> · agrees on {Object.entries(r.agreement).filter(([, v]) => v === true).map(([k]) => k).join(", ") || "nothing"}</>}. A proposal never becomes a signal.</p>}
        </div>}
      </form>
    </Panel>
  );
}
