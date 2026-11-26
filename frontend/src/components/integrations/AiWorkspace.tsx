"use client";
import Link from "next/link";
import { useMemo, useRef, useState } from "react";
import { newIdempotencyKey } from "@/api/approvalHooks";
import { AI_CODE, aiError, useAiModels, useAiRefreshCatalogue, useAiRoutes, useAiRun, useAiRuns, useAiUsage } from "@/api/aiHooks";
import type { AiModelT } from "@/api/aiTypes";
import type { IntegrationInstanceT } from "@/api/integrationTypes";
import { deriveState } from "@/state/dataState";
import { formatIst } from "@/lib/format";
import { Banner, Button, Field } from "@/ui/primitives";
import { DataTable } from "@/ui/table";
import { DataRegion } from "@/ui/state";
import { LoadedAt, Section, label } from "@/components/desk/parts";

export const usd = (n: number | null | undefined, dp = 6): string => (n === null || n === undefined ? "UNKNOWN" : `$${n.toFixed(dp)}`);
export const price = (m: AiModelT): string => (m.inputPricePerMTok === null || m.outputPricePerMTok === null ? "UNKNOWN" : `${usd(m.inputPricePerMTok, 4)} in / ${usd(m.outputPricePerMTok, 4)} out per 1M tokens (${m.priceSource === "PROVIDER_API" ? "from the provider" : "verified by an administrator"})`);
const APPROVAL_CLS: Record<string, string> = { APPROVED: "b-ok", DISABLED: "b-na", UNREVIEWED: "b-neutral" };
function Err({ e }: { e: unknown }) { const x = aiError(e); return <Banner tone="info" label={x.title.toUpperCase()}>{x.detail}</Banner>; }

/** Provider panel for an AI connection: catalogue refresh and health. The key is managed (write-only) in the panel above. */
export function AiProviderPanel({ inst }: { inst: IntegrationInstanceT }) {
  const refresh = useAiRefreshCatalogue(), [msg, setMsg] = useState<string | null>(null), ready = inst.dimensions.auth === "AUTHENTICATED" && !inst.disconnected;
  return (
    <Section id="ai-p" title={`${inst.name} · AI provider`}>
      <div className="grid" data-testid="ai-provider-panel">
        <dl className="kv stack"><dt>Authentication</dt><dd>{label(inst.dimensions.auth)}</dd><dt>Last successful test</dt><dd>{inst.lastTest.ok && inst.lastTest.at ? formatIst(inst.lastTest.at) : <span className="muted">none</span>}</dd><dt>Last error</dt><dd>{inst.lastTest.ok === false ? inst.lastTest.errorCode : <span className="muted">none</span>}</dd><dt>Credential expiry</dt><dd><span className="muted">not exposed by this provider&rsquo;s API</span></dd></dl>
        <p className="xs muted">Refreshing reads the provider&rsquo;s own model list into the platform catalogue. Listed is not approved: an administrator approves models, and only approved, priced models are ever called.</p>
        {msg && <p role="status" className="small" data-testid="ai-refresh-done"><b>{msg}</b></p>}
        {refresh.isError && <Err e={refresh.error} />}
        <div><Button disabled={!ready || refresh.isPending} onClick={() => { setMsg(null); refresh.mutate({ id: inst.id }, { onSuccess: (r) => setMsg(`Catalogue refreshed: ${r.models} models listed${r.delisted ? `, ${r.delisted} no longer listed` : ""}${r.complete ? "" : " (partial list: nothing was marked unlisted)"}.`) }); }}>Refresh model catalogue</Button></div>
        {!ready && <p className="xs muted">Run a successful connection test first.</p>}
        <p className="small m-0"><Link href="/admin/ai" data-testid="ai-gateway-link">Open the AI control centre</Link> <span className="xs muted">budget, models, routing, monitoring</span></p>
      </div>
    </Section>
  );
}

/** AI workspace in the Integration Hub: catalogue (read-only for traders), routing (read-only), run an approved task, recent runs with provenance, usage and budgets. */
export function AiWorkspace() {
  const models = useAiModels(), routes = useAiRoutes(), usage = useAiUsage(), runs = useAiRuns(), run = useAiRun(), key = useRef(newIdempotencyKey());
  const [q, setQ] = useState(""), [prov, setProv] = useState(""), [appr, setAppr] = useState(""), [sel, setSel] = useState<string | null>(null), [task, setTask] = useState("SENTIMENT"), [input, setInput] = useState(""), [pick, setPick] = useState(""), [ev, setEv] = useState(""), [msg, setMsg] = useState<string | null>(null), [evErr, setEvErr] = useState<string | null>(null);
  const all = useMemo(() => models.data?.models ?? [], [models.data]), shown = useMemo(() => all.filter((m) => (prov === "" || m.provider === prov) && (appr === "" || m.approval === appr) && (q.trim() === "" || `${m.modelId} ${m.displayName}`.toLowerCase().includes(q.trim().toLowerCase()))).slice(0, 200), [all, q, prov, appr]);
  const detail = all.find((m) => `${m.provider}/${m.modelId}` === sel) ?? null, route = routes.data?.routes.find((r) => r.task === task) ?? null, permitted = route ? [route.primary, route.fallback].filter((x): x is { provider: "openai" | "anthropic" | "openrouter"; model: string } => x !== null) : [];
  const submit = (e: React.FormEvent) => {
    e.preventDefault(); setMsg(null); setEvErr(null); const ids = ev.split(",").map((s) => s.trim()).filter(Boolean);
    if (ids.length > 5 || ids.some((s) => !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(s))) { setEvErr("Evidence must be up to 5 news evidence ids (UUIDs), comma-separated."); return; }
    const m = pick ? permitted.find((p) => `${p.provider}/${p.model}` === pick) : undefined;
    run.mutate({ task, idempotencyKey: key.current, input, ...(ids.length ? { evidence: ids.map((id) => ({ kind: "news_evidence", id })) } : {}), ...(m ? { model: m } : {}) }, { onSuccess: (r) => { setMsg(`${label(r.run.status)}${r.created ? "" : " (existing result for this request)"}. ${AI_CODE[r.run.errorCode ?? ""] ?? r.run.errorCode ?? ""}`); key.current = newIdempotencyKey(); } });
  };
  const b = usage.data?.budget, l = usage.data?.limits;
  return (
    <Section id="ai" title="AI providers, models and tasks" aside={<LoadedAt updatedAt={models.dataUpdatedAt} />}>
      <div className="grid" data-testid="ai-workspace">
        <Banner tone="info" label="ADVISORY">AI output is AI-DERIVED and advisory only. It can never approve or place a trade, change risk limits or sizing, override circuit breakers or bypass human approval. Original evidence is never changed.</Banner>
        <h3 className="small">Model catalogue</h3>
        <div className="row">
          <Field id="ai-q" label="Search models" value={q} maxLength={60} onChange={(e) => setQ(e.target.value)} />
          <div className="field"><label htmlFor="ai-prov">Provider</label><select id="ai-prov" className="input" value={prov} onChange={(e) => setProv(e.target.value)}><option value="">All</option><option value="openai">OpenAI</option><option value="anthropic">Anthropic</option><option value="openrouter">OpenRouter</option></select></div>
          <div className="field"><label htmlFor="ai-appr">Approval</label><select id="ai-appr" className="input" value={appr} onChange={(e) => setAppr(e.target.value)}><option value="">All</option><option value="APPROVED">Approved</option><option value="UNREVIEWED">Unreviewed</option><option value="DISABLED">Disabled</option></select></div>
        </div>
        <DataRegion state={deriveState({ loading: models.isLoading, error: models.error, hasData: !!models.data, empty: shown.length === 0, privateRoute: true })} what="models" emptyHint="No models yet. Connect a provider and refresh its catalogue." onRetry={() => void models.refetch()}>
          <DataTable wide caption="AI model catalogue" rows={shown} rowKey={(m) => `${m.provider}/${m.modelId}`} columns={[
            { key: "m", header: "Model", wrap: true, render: (m) => <><b>{m.displayName}</b><span className="xs muted"> · {m.provider} · {m.modelId}</span></> },
            { key: "a", header: "Approval", render: (m) => <span className={`badge ${APPROVAL_CLS[m.approval]}`}>{label(m.approval)}</span> },
            { key: "c", header: "Context", hideOnMobile: true, render: (m) => (m.contextWindow ? m.contextWindow.toLocaleString("en-IN") : "UNKNOWN") },
            { key: "p", header: "Price", wrap: true, hideOnMobile: true, render: (m) => <span className="xs">{m.inputPricePerMTok === null ? "UNKNOWN" : `${usd(m.inputPricePerMTok, 4)} / ${usd(m.outputPricePerMTok, 4)}`}</span> },
            { key: "s", header: "Seen working", hideOnMobile: true, render: (m) => (m.lastSuccessAt ? <span className="xs">{formatIst(m.lastSuccessAt)}</span> : <span className="xs muted">never</span>) },
            { key: "x", header: "", render: (m) => <Button onClick={() => setSel(`${m.provider}/${m.modelId}`)} aria-label={`Details of ${m.modelId}`}>Details</Button> },
          ]} />
        </DataRegion>
        {detail && (
          <dl className="kv stack" data-testid="ai-model-detail">
            <dt>Model</dt><dd>{detail.displayName} ({detail.provider} · {detail.modelId})</dd><dt>Listed by provider</dt><dd>{detail.listed ? `yes (last seen ${formatIst(detail.catalogueSeenAt)})` : "no longer listed"}{detail.lifecycle ? ` · ${detail.lifecycle}` : ""}</dd>
            <dt>Approval</dt><dd>{label(detail.approval)}{detail.approvalNote ? ` · ${detail.approvalNote}` : ""}</dd><dt>Context window</dt><dd>{detail.contextWindow ?? "UNKNOWN (not exposed)"}</dd><dt>Max output</dt><dd>{detail.maxOutputTokens ?? "UNKNOWN"}</dd>
            <dt>Modalities</dt><dd>{detail.inputModalities.length ? `${detail.inputModalities.join(", ")} → ${detail.outputModalities.join(", ") || "?"}` : "UNKNOWN (not exposed)"}</dd>
            <dt>Capabilities</dt><dd className="xs">{Object.keys(detail.capabilities).length ? Object.entries(detail.capabilities).map(([k, v]) => `${k}: ${Array.isArray(v) ? v.join(" ") : String(v)}`).join(" · ") : "none exposed"}</dd>
            <dt>Pricing</dt><dd>{price(detail)}{detail.priceVerifiedAt ? ` · verified ${formatIst(detail.priceVerifiedAt)}` : ""}{detail.priceReference ? <> · <a href={detail.priceReference} target="_blank" rel="noreferrer noopener">source</a></> : null}</dd>
          </dl>
        )}
        <h3 className="small">Task routing (set by an administrator)</h3>
        <DataRegion state={deriveState({ loading: routes.isLoading, error: routes.error, hasData: !!routes.data, empty: false, privateRoute: true })} what="routes" onRetry={() => void routes.refetch()}>
          {routes.data && <DataTable wide caption="AI task routing" rows={routes.data.routes} rowKey={(r) => r.task} columns={[{ key: "t", header: "Task", render: (r) => label(r.task) }, { key: "e", header: "Enabled", render: (r) => (r.enabled ? <span className="badge b-ok">Enabled</span> : <span className="badge b-na">Off</span>) }, { key: "p", header: "Primary", wrap: true, render: (r) => <span className="xs">{r.primary ? `${r.primary.provider} · ${r.primary.model}` : "none"}</span> }, { key: "f", header: "Fallback", wrap: true, hideOnMobile: true, render: (r) => <span className="xs">{r.fallback ? `${r.fallback.provider} · ${r.fallback.model}` : "none"}</span> }]} />}
        </DataRegion>
        <h3 className="small">Run a task</h3>
        <form className="grid" onSubmit={submit} data-testid="ai-run-form">
          <div className="field"><label htmlFor="ai-task">Task</label><select id="ai-task" className="input" value={task} onChange={(e) => { setTask(e.target.value); setPick(""); }}>{(models.data?.tasks ?? []).map((t) => <option key={t} value={t}>{label(t)}</option>)}</select></div>
          <div className="field"><label htmlFor="ai-model">Model (only the task&rsquo;s permitted models)</label><select id="ai-model" className="input" value={pick} onChange={(e) => setPick(e.target.value)}><option value="">Route default (primary, then approved fallback)</option>{permitted.map((p) => <option key={`${p.provider}/${p.model}`} value={`${p.provider}/${p.model}`}>{p.provider} · {p.model}</option>)}</select></div>
          <div className="field"><label htmlFor="ai-input">Your request (3-1800 characters)</label><textarea id="ai-input" className="input" rows={3} maxLength={1800} value={input} onChange={(e) => setInput(e.target.value)} /></div>
          <Field id="ai-ev" label="Evidence references (news evidence ids, optional)" value={ev} maxLength={200} onChange={(e) => setEv(e.target.value)} />
          {evErr && <p role="alert" className="small">{evErr}</p>}
          {msg && <p role="status" className="small" data-testid="ai-run-done"><b>{msg}</b></p>}
          {run.isError && <Err e={run.error} />}
          <div><Button type="submit" variant="primary" disabled={run.isPending || input.trim().length < 3}>Run task</Button></div>
        </form>
        <h3 className="small">Recent AI results (AI-derived, advisory)</h3>
        <DataRegion state={deriveState({ loading: runs.isLoading, error: runs.error, hasData: !!runs.data, empty: !!runs.data && runs.data.runs.length === 0, privateRoute: true })} what="AI results" emptyHint="No AI requests yet." onRetry={() => void runs.refetch()}>
          {runs.data && <DataTable wide caption="AI results and provenance" rows={runs.data.runs} rowKey={(r) => r.id} columns={[
            { key: "w", header: "Requested", render: (r) => <span className="xs">{formatIst(r.requestedAt)}</span> }, { key: "t", header: "Task", render: (r) => label(r.task) },
            { key: "s", header: "Status", render: (r) => <span className={`badge ${r.status === "SUCCEEDED" ? "b-ok" : r.status === "BLOCKED" ? "b-na" : "b-warn"}`}>{label(r.status)}</span> },
            { key: "o", header: "Output (AI-DERIVED)", wrap: true, render: (r) => (r.output ? <span className="xs" data-testid="ai-output"><span className="badge b-fix">AI-DERIVED</span> {Object.entries(r.output).filter(([k]) => !k.startsWith("_")).map(([k, v]) => `${k}: ${typeof v === "object" ? JSON.stringify(v) : String(v)}`).join(" · ").slice(0, 400)}</span> : <span className="xs">{AI_CODE[r.errorCode ?? ""] ?? r.errorCode}</span>) },
            { key: "p", header: "Provenance", wrap: true, hideOnMobile: true, render: (r) => <span className="xs">{r.provider ? `${r.provider} · ${r.model}` : "no model"} · prompt {r.promptVersion ?? "?"} · {r.attempts.map((a) => `${a.provider}:${a.outcome.toLowerCase()}${a.reason ? `(${a.reason})` : a.code ? `(${a.code})` : ""}`).join(" → ") || "no attempt"}{r.evidenceRefs.length ? ` · evidence ${r.evidenceRefs.length}` : ""}</span> },
            { key: "c", header: "Cost", hideOnMobile: true, render: (r) => <span className="xs">{r.costClass === "ACTUAL" ? `actual ${usd(r.actualCostUsd)}` : r.costClass === "ESTIMATED" ? `estimated ${usd(r.estimatedCostUsd)}` : r.costClass === "UNKNOWN" ? "unknown (worst case counted)" : "none"}</span> },
          ]} />}
        </DataRegion>
        <h3 className="small">Usage and budgets (this month, UTC)</h3>
        <DataRegion state={deriveState({ loading: usage.isLoading, error: usage.error, hasData: !!usage.data, empty: false, privateRoute: true })} what="usage" onRetry={() => void usage.refetch()}>
          {b && l && usage.data && <>
            <p className="small" data-testid="ai-budget">You: today {usd(b.userDayUsd)} of {usd(l.userDayUsd, 2)} · month {usd(b.userMonthUsd)} of {usd(l.userMonthUsd, 2)}. Platform (all users, aggregate): today {usd(b.platformDayUsd)} of {usd(l.platformDayUsd, 2)} · month {usd(b.platformMonthUsd)} of {usd(l.platformMonthUsd, 2)}.</p>
            <p className="small" data-testid="ai-cost-split">Platform month by cost class: actual (provider-reported) {usd(b.platformActualMonthUsd)} · estimated {usd(b.platformEstimatedMonthUsd)} · uncertain (worst case of timed-out calls) {usd(b.platformUncertainMonthUsd)} · reserved for calls in progress {usd(b.platformReservedMonthUsd)}.</p>
            <DataTable wide caption="Your AI usage by provider, model and task" rows={usage.data.mine} rowKey={(r) => `${r.provider}${r.model}${r.task}${r.outcome}${r.costClass}`} columns={[{ key: "p", header: "Provider · model", wrap: true, render: (r) => <span className="xs">{r.provider} · {r.model}</span> }, { key: "t", header: "Task", render: (r) => label(r.task) }, { key: "o", header: "Outcome", render: (r) => (r.outcome === "BUDGET_BLOCKED" ? <span className="badge b-warn">Budget rejected</span> : label(r.outcome)) }, { key: "n", header: "Requests", render: (r) => r.requests }, { key: "k", header: "Tokens in/out", hideOnMobile: true, render: (r) => `${r.inputTokens} / ${r.outputTokens}` }, { key: "c", header: "Cost", render: (r) => <span className="xs">{r.costClass === "ACTUAL" ? "actual" : r.costClass === "ESTIMATED" ? "estimated" : r.costClass.toLowerCase()} {usd(r.costUsd)}</span> }]} />
            <p className="xs muted">{usage.data.note}</p>
          </>}
        </DataRegion>
      </div>
    </Section>
  );
}
