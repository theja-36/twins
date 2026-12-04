"use client";
/**
 * ADMIN · AI Agents (terminal). Replaces the classic AI control centre (src/components/admin/AdminAiScreen.tsx) and adds the honest agent inventory: deterministic research agents,
 * LLM agents with their routes, AI task routes no agent uses, and Integration Experts. OpenRouter supplies the models; TWINS decides how much is spent, which models are used, which agents
 * may use them and when AI stops. Every figure comes from the server; every write is the classic request body; no key is ever shown. AI output is advisory and never a trade.
 */
import { useMemo, useState } from "react";
import type { PublicUser } from "@twins/api-contracts";
import { useAiOverview } from "@/api/aiHooks";
import { Async, Callout, PageHeader, TabPanel, Tabs } from "@/ds/components";
import { AgentsTab } from "./AgentsTab";
import { BudgetTab } from "./BudgetTab";
import { ModelsTab } from "./ModelsTab";
import { SpendTab } from "./SpendTab";
import { BudgetBadge, GatewayBadge } from "./parts";

export const PATHS: string[] = ["/admin/ai"];
type Tab = "agents" | "models" | "budget" | "spend";
const TAB_FOR: Record<string, Tab> = { "/admin/ai": "agents" };

export function AgentsArea({ path }: { user: PublicUser; path: string }) {
  const ov = useAiOverview(), [tab, setTab] = useState<Tab>(TAB_FOR[path] ?? "agents");
  const o = ov.data, owner = o?.canEdit === true;
  const agents = useMemo(() => Object.fromEntries((o?.agents ?? []).map((a) => [a.task, a.agent])), [o]);
  const stop = o?.alerts.filter((a) => a.level !== "INFO") ?? [], info = o?.alerts.filter((a) => a.level === "INFO") ?? [];
  return (
    <>
      <PageHeader title="AI Agents" subtitle="Every agent TWINS has, what kind it is and whether it can run; OpenRouter models, routing, TWINS's own AI budget and spend. AI explains and proposes; validation, risk, sizing, approval and orders stay deterministic."
        meta={o ? <span className="ds-status"><GatewayBadge state={o.gateway.state} /><BudgetBadge state={o.budget.state} /></span> : null} />
      {stop.map((a) => <div key={a.code} role="alert" data-testid={`ai-alert-${a.code}`}><Callout tone={a.level === "STOP" ? "bad" : "warn"}><div><strong>{a.level === "STOP" ? "AI stopped." : "AI budget."}</strong> {a.text}</div></Callout></div>) /* a reached limit is never folded */}
      {info.map((a) => <p key={a.code} className="ds-muted ds-small" data-testid={`ai-alert-${a.code}`}>{a.text}</p>)}
      <Tabs label="AI Agents sections" value={tab} onChange={setTab} tabs={[{ id: "agents", label: "Agents" }, { id: "models", label: "Models & providers" }, { id: "budget", label: "Budget" }, { id: "spend", label: "Spend & monitoring" }]} />
      <TabPanel id={tab}>
        <div className="ds-grid">
          <Async q={ov}>{(d) => <>
            {tab === "agents" && <AgentsTab o={d} />}
            {tab === "models" && <ModelsTab o={d} owner={owner} agents={agents} />}
            {tab === "budget" && <BudgetTab o={d} owner={owner} />}
            {tab === "spend" && <SpendTab o={d} agents={agents} />}
          </>}</Async>
        </div>
      </TabPanel>
    </>
  );
}
