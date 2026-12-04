"use client";
/**
 * Models & providers tab: THE OpenRouter connection (state only; the key is never shown, only whether one is configured), the model catalogue with approvals and verified prices, model health,
 * the recommended routing and every AI task route. Every write is the classic request body, owner-only exactly as in the classic AI control centre.
 */
import Link from "next/link";
import { useMemo, useState } from "react";
import { useAdminAi, useAiGateway, useAiHealth, useAiModels, useAiRecommendations, useAiRoutes } from "@/api/aiHooks";
import type { AiModelT, AiOverviewT, AiRouteT } from "@/api/aiTypes";
import { formatIst } from "@/lib/format";
import { Async, Badge, Button, DataTable, Drawer, EmptyState, KeyValue, Panel, SearchInput, TextField } from "@/ds/components";
import { AiErr, Check, Chips, Done, GatewayBadge, HEALTH_TONE, OnOff, money, orRef, price, say } from "./parts";

export function ModelsTab({ o, owner, agents }: { o: AiOverviewT; owner: boolean; agents: Record<string, string> }) {
  const models = useAiModels(true), routes = useAiRoutes(true);
  return (
    <>
      <Connection o={o} owner={owner} />
      <Panel title="Models" flush><Async q={models}>{(d) => <Models models={d.models} owner={owner} />}</Async></Panel>
      <Health />
      <Async q={models}>{(m) => <Async q={routes}>{(r) => <Routing models={m.models} routes={r.routes} agents={agents} owner={owner} />}</Async>}</Async>
    </>
  );
}

function Connection({ o, owner }: { o: AiOverviewT; owner: boolean }) {
  const gw = useAiGateway(), [msg, setMsg] = useState<string | null>(null), g = o.gateway, k = g.key;
  return (
    <Panel title="OpenRouter connection" meta={<GatewayBadge state={g.state} />}>
      <div data-testid="ai-connection"><KeyValue rows={[
        ["Provider", "OpenRouter (TWINS's only AI gateway)"],
        ["Connection", <span key="c" className="ds-status"><GatewayBadge state={g.state} />{g.lastTestAt && <span className="ds-muted ds-xsmall">tested {formatIst(g.lastTestAt)}</span>}</span>],
        ["API key", g.credentialVersion !== null ? "Configured (the key is never shown)" : "Not configured"],
        ["Used on OpenRouter", k.usageMonthlyUsd === null ? <span key="u" className="ds-muted">Not available: key not checked</span> : `${money(k.usageMonthlyUsd)} this month (OpenRouter's figure)`],
        ["Key limit on OpenRouter", <span key="l" data-testid="ai-key-limit">{k.checkedAt === null ? <span className="ds-muted">not checked</span> : k.limitUsd === null ? <span className="ds-muted">none (optional)</span> : <>{money(k.limitUsd)} · {k.limitReset ? `resets ${k.limitReset}` : "never resets"} · optional, set on openrouter.ai</>}</span>],
        ["Models listed", g.catalogue.refreshedAt ? <span key="m">{g.catalogue.models ?? 0} · refreshed {formatIst(g.catalogue.refreshedAt)}{g.catalogue.error && <> <Badge tone="warn">refresh failed</Badge></>}</span> : <span key="m" className="ds-muted">never refreshed</span>],
      ]} /></div>
      {msg && <Done id="ai-gw-done">{msg}</Done>}
      {gw.isError && <AiErr e={gw.error} />}
      <div className="ds-toolbar ds-mt-2">
        <Button disabled={gw.isPending || g.state !== "READY"} onClick={() => { setMsg(null); gw.mutate({ path: "gateway/check-key", body: {} }, { onSuccess: () => setMsg("Key checked.") }); }}>Check key</Button>
        <Button disabled={gw.isPending} onClick={() => { setMsg(null); gw.mutate({ path: "catalogue/refresh", body: {} }, { onSuccess: (r) => setMsg(`Models refreshed: ${r.models ?? 0} listed.`) }); }}>Refresh models</Button>
        <Link className="ds-btn" href="/integrations" data-testid="ai-manage-connection">{owner ? "Manage connection" : "View connection"}</Link>
      </div>
      <p className="ds-muted ds-xsmall ds-mt-2">OpenRouter supplies the models and bills its own account. TWINS&rsquo;s budget does not depend on a limit set on openrouter.ai. Keys are entered only in the Integration Hub&rsquo;s write-only credential form.</p>
    </Panel>
  );
}

const PREFERRED = /^(deepseek|qwen)\/|^google\/gemini.*flash-lite/i;
function Models({ models, owner }: { models: AiModelT[]; owner: boolean }) {
  const health = useAiHealth(), act = useAdminAi(), [q, setQ] = useState(""), [show, setShow] = useState<"approved" | "preferred" | "all">("approved"), [msg, setMsg] = useState<string | null>(null), [sel, setSel] = useState<string | null>(null);
  const [pin, setPin] = useState(""), [pout, setPout] = useState(""), [pref, setPref] = useState("");
  const h = useMemo(() => new Map((health.data?.models ?? []).map((x) => [x.modelId, x])), [health.data]);
  const shown = models.filter((m) => m.provider === "openrouter" && (show === "all" ? true : show === "approved" ? m.approval === "APPROVED" : PREFERRED.test(m.modelId))).filter((m) => q.trim() === "" || `${m.modelId} ${m.displayName}`.toLowerCase().includes(q.trim().toLowerCase())).slice(0, 60);
  const detail = models.find((m) => m.provider === "openrouter" && m.modelId === sel) ?? null;
  const go = (path: "models/approval" | "models/price", body: Record<string, unknown>, ok: string) => { setMsg(null); act.mutate({ path, body }, { onSuccess: () => setMsg(ok) }); };
  return (
    <div className="ds-grid" data-testid="ai-models">
      <div className="ds-toolbar">
        <Chips label="Which models" value={show} onChange={setShow} options={[["approved", "Approved"], ["preferred", "Preferred families"], ["all", "All"]]} />
        <SearchInput label="Search models" value={q} maxLength={60} onChange={(e) => setQ(e.target.value)} />
      </div>
      {msg && <Done id="ai-model-done">{msg}</Done>}
      {act.isError && <AiErr e={act.error} />}
      <DataTable caption="AI models (OpenRouter only)" rows={shown} rowKey={(m) => m.modelId}
        empty={<div data-testid="ai-models-empty"><EmptyState title={show === "approved" ? "No model is approved yet" : "No model matches"}>{show === "approved" ? "Look under Preferred families." : null}</EmptyState></div>}
        columns={[
          { key: "m", header: "Model", render: (m) => <span data-testid={`model-card-${m.modelId}`}><span className="ds-strong">{m.displayName}</span><div className="ds-muted ds-mono ds-xsmall">{m.modelId}</div></span>, sort: (m) => m.modelId },
          { key: "p", header: "Price", render: (m) => <span className="ds-xsmall">{price(m)}</span> },
          { key: "c", header: "Context", render: (m) => { const caps = m.capabilities as Record<string, unknown>; return <span className="ds-muted ds-xsmall">{m.contextWindow ? `${m.contextWindow.toLocaleString("en-IN")} tokens` : "—"}{caps["jsonMode"] === true ? " · JSON" : ""}{caps["free"] === true ? " · free variant (never used)" : ""}</span>; } },
          { key: "a", header: "State", render: (m) => { const x = h.get(m.modelId); return <span className="ds-status"><Badge tone={m.approval === "APPROVED" ? "ok" : m.approval === "DISABLED" ? "bad" : "off"}>{say(m.approval)}</Badge>{x && <Badge tone={HEALTH_TONE[x.state] ?? "off"}>{say(x.state)}</Badge>}{!m.listed && <Badge tone="bad">Not listed</Badge>}</span>; }, sort: (m) => m.approval },
          ...(owner ? [{ key: "x", header: "Actions", render: (m: AiModelT) => <span className="ds-toolbar">
            {m.approval !== "APPROVED"
              ? <Button size="sm" disabled={act.isPending || !m.listed} onClick={() => go("models/approval", { provider: "openrouter", model: m.modelId, approval: "APPROVED" }, `Approved ${m.modelId}.`)} aria-label={`Approve ${m.modelId}`}>Approve</Button>
              : <Button size="sm" disabled={act.isPending} onClick={() => go("models/approval", { provider: "openrouter", model: m.modelId, approval: "DISABLED" }, `Disabled ${m.modelId}.`)} aria-label={`Disable ${m.modelId}`}>Disable</Button>}
            <Button size="sm" variant="ghost" onClick={() => { setSel(m.modelId); setPin(m.inputPricePerMTok?.toString() ?? ""); setPout(m.outputPricePerMTok?.toString() ?? ""); setPref(m.priceReference ?? ""); }} aria-label={`Price ${m.modelId}`}>Price</Button>
          </span> }] : []),
        ]} />
      <Drawer open={owner && !!detail} title={detail ? `Verified price for ${detail.modelId}` : "Price"} onClose={() => setSel(null)}>
        {detail && <form className="ds-grid" data-testid="admin-ai-price" onSubmit={(e) => { e.preventDefault(); go("models/price", { provider: "openrouter", model: detail.modelId, inputPerMTok: Number(pin), outputPerMTok: Number(pout), reference: pref.trim() }, `Price recorded for ${detail.modelId}.`); }}>
          <p className="ds-muted ds-small">Current: {price(detail)}. OpenRouter&rsquo;s own price is refreshed with the catalogue; enter one only if you verified it on the official pricing page.</p>
          <TextField id="aa-pin" label="Input USD per 1M tokens" value={pin} maxLength={10} inputMode="decimal" onChange={(e) => setPin(e.target.value)} />
          <TextField id="aa-pout" label="Output USD per 1M tokens" value={pout} maxLength={10} inputMode="decimal" onChange={(e) => setPout(e.target.value)} />
          <TextField id="aa-ref" label="Official pricing page (https)" value={pref} maxLength={250} onChange={(e) => setPref(e.target.value)} />
          {msg && <Done id="ai-price-done">{msg}</Done>}
          {act.isError && <AiErr e={act.error} />}
          <div className="ds-toolbar"><Button type="submit" variant="primary" disabled={act.isPending || pref.trim() === ""}>Record price</Button><Button disabled={act.isPending || detail.priceSource !== "ADMIN_ENTERED"} onClick={() => go("models/price", { provider: "openrouter", model: detail.modelId, clear: true }, "Price cleared.")}>Clear price</Button></div>
        </form>}
      </Drawer>
    </div>
  );
}

function Health() {
  const health = useAiHealth();
  return (
    <Panel title="Model health (7 days)" flush>
      <Async q={health} isEmpty={(d) => d.models.length === 0} empty={<EmptyState title="No approved model has been used yet" />}>{(d) => (
        <DataTable caption="Model health over seven days" rows={d.models} rowKey={(m) => m.modelId} columns={[
          { key: "m", header: "Model", render: (m) => <span data-testid={`health-${m.modelId}`}><span className="ds-strong">{m.displayName}</span><div className="ds-muted ds-mono ds-xsmall">{m.modelId}</div></span>, sort: (m) => m.modelId },
          { key: "s", header: "Health", render: (m) => <Badge tone={HEALTH_TONE[m.state] ?? "off"}>{say(m.state)}</Badge>, sort: (m) => m.state },
          { key: "r", header: "Requests", num: true, render: (m) => `${m.attempts} requests`, sort: (m) => m.attempts },
          { key: "o", header: "Ok · invalid · failed", num: true, render: (m) => `${m.ok} · ${m.invalid} · ${m.failed}` },
          { key: "l", header: "Mean latency", num: true, render: (m) => (m.meanLatencyMs === null ? "—" : `${m.meanLatencyMs} ms`) },
          { key: "f", header: "Last failure", render: (m) => <span className="ds-muted ds-small">{m.lastFailure ? say(m.lastFailure) : "—"}</span> },
        ]} />)}</Async>
    </Panel>
  );
}

type LegT = { label: string; best: { modelId: string; approved: boolean } | null } | null;
const legCell = (l: LegT) => <span className="ds-xsmall">{l?.best ? <>{l.best.modelId}{!l.best.approved && <> <Badge tone="warn">approve first</Badge></>}</> : <span className="ds-muted">{l ? `none listed (${l.label})` : "none"}</span>}</span>;

function Routing({ models, routes, agents, owner }: { models: AiModelT[]; routes: AiRouteT[]; agents: Record<string, string>; owner: boolean }) {
  const act = useAdminAi(), gw = useAiGateway(), recs = useAiRecommendations(owner), [msg, setMsg] = useState<string | null>(null), [enable, setEnable] = useState(true), [open, setOpen] = useState<string | null>(null);
  const approved = models.filter((m) => m.provider === "openrouter" && m.approval === "APPROVED").map((m) => m.modelId);
  const order = Object.keys(agents);
  const shown = [...routes].filter((r) => order.includes(r.task)).sort((a, b) => order.indexOf(a.task) - order.indexOf(b.task));
  const sel = shown.find((r) => r.task === open) ?? null;
  const name = (t: string) => agents[t] ?? say(t);
  return (
    <>
      {owner && recs.data && (
        <Panel title="Recommended models">
          <div className="ds-grid" data-testid="ai-recommendations">
            <DataTable caption="Recommended routing" rows={recs.data.tasks} rowKey={(t) => t.task} columns={[
              { key: "a", header: "Agent", render: (t) => t.agent },
              { key: "p", header: "Model", render: (t) => legCell(t.primary) },
              { key: "f", header: "If it fails", render: (t) => legCell(t.fallback) },
              { key: "x", header: "If quality is low", render: (t) => legCell(t.escalation) },
            ]} />
            <div className="ds-toolbar">
              <Check id="ai-recs-enable" label="Switch the agents on" checked={enable} onChange={setEnable} />
              <Button variant="primary" disabled={gw.isPending} onClick={() => { const tasks = recs.data.tasks.map((t) => t.task); setMsg(null); gw.mutate({ path: "routes/apply-recommended", body: { tasks, enable } }, { onSuccess: (r) => { const ok = (r.results ?? []).filter((x) => x.applied).length, no = (r.results ?? []).length - ok; setMsg(`Applied to ${ok} agent${ok === 1 ? "" : "s"}${no ? `; ${no} need an approved model first` : ""}.`); } }); }}>Apply recommended</Button>
            </div>
            <p className="ds-muted ds-xsmall">Balanced routing: economical models first (DeepSeek Flash, then Qwen Flash), DeepSeek Pro only when an answer is weak and the budget is below its critical level. Only approved models are ever assigned. Telegram-sourced agents are refused by the server.</p>
          </div>
        </Panel>
      )}
      <Panel title="Agent routing" meta={`${shown.filter((r) => r.enabled).length} of ${shown.length} on`} flush>
        {msg && <Done id="admin-ai-done">{msg}</Done>}
        {(act.isError || gw.isError) && <AiErr e={act.error ?? gw.error} />}
        <DataTable caption="AI task routes" rows={shown} rowKey={(r) => r.task} empty={<EmptyState title="No route is configured" />} columns={[
          { key: "a", header: "Agent", render: (r) => <span data-testid={`route-${r.task}`}><span className="ds-strong">{name(r.task)}</span><div className="ds-muted ds-mono ds-xsmall">{r.task}</div></span>, sort: (r) => name(r.task) },
          { key: "s", header: "State", render: (r) => <OnOff on={r.enabled} />, sort: (r) => (r.enabled ? 0 : 1) },
          { key: "p", header: "Model", render: (r) => <span className="ds-xsmall">{r.primary?.model ?? "none"}</span> },
          { key: "f", header: "If it fails", render: (r) => <span className="ds-xsmall">{r.fallback?.model ?? "none"}</span> },
          { key: "x", header: "If quality is low", render: (r) => <span className="ds-xsmall">{r.escalation?.model ?? "none"}</span> },
          { key: "b", header: "Allowance", num: true, render: (r) => money(r.monthlyBudgetUsd) },
          { key: "e", header: "", render: (r) => <Button size="sm" onClick={() => setOpen(r.task)} aria-label={`${owner ? "Edit" : "View"} ${name(r.task)}`}>{owner ? "Edit" : "View"}</Button> },
        ]} />
      </Panel>
      <Drawer open={!!sel} title={sel ? name(sel.task) : "Route"} onClose={() => setOpen(null)}>
        {sel && <RouteForm key={`${sel.task}-${sel.updatedAt}`} r={sel} agent={name(sel.task)} approved={approved} owner={owner} busy={act.isPending} msg={msg} err={act.isError ? act.error : null}
          onSave={(body) => { setMsg(null); act.mutate({ path: "routes", body }, { onSuccess: () => setMsg(`Saved ${name(sel.task)}.`) }); }} />}
      </Drawer>
    </>
  );
}

function RouteForm({ r, approved, agent, owner, onSave, busy, msg, err }: { r: AiRouteT; approved: string[]; agent: string; owner: boolean; onSave: (b: Record<string, unknown>) => void; busy: boolean; msg: string | null; err: unknown }) {
  const [en, setEn] = useState(r.enabled), [p, setP] = useState(r.primary?.model ?? ""), [f, setF] = useState(r.fallback?.model ?? ""), [x, setX] = useState(r.escalation?.model ?? ""), [b, setB] = useState(String(r.monthlyBudgetUsd ?? "")), [qm, setQm] = useState(String(r.qualityMin ?? ""));
  const opts = (cur: string) => [...new Set([...approved, ...(cur ? [cur] : [])])];
  const sel = (id: string, l: string, v: string, set: (s: string) => void) => <div className="ds-field"><label className="ds-label" htmlFor={id}>{l}</label><select id={id} className="ds-select" value={v} disabled={!owner} onChange={(e) => set(e.target.value)}><option value="">none</option>{opts(v).map((o) => <option key={o} value={o}>{o}</option>)}</select></div>;
  return (
    <form className="ds-grid" data-testid={`route-form-${r.task}`} onSubmit={(e) => { e.preventDefault(); onSave({ task: r.task, enabled: en, primary: orRef(p), fallback: orRef(f), escalation: orRef(x), ...(b !== "" ? { monthlyBudgetUsd: Number(b) } : {}), ...(qm !== "" ? { qualityMin: Number(qm) } : {}) }); }}>
      {!owner && <p className="ds-muted ds-small">Only the platform owner changes routing.</p>}
      {sel(`p-${r.task}`, "Model", p, setP)}{sel(`f-${r.task}`, "If it fails", f, setF)}{sel(`x-${r.task}`, "If quality is low", x, setX)}
      <TextField id={`b-${r.task}`} label="Monthly allowance (USD)" value={b} maxLength={8} inputMode="decimal" disabled={!owner} onChange={(e) => setB(e.target.value)} />
      <TextField id={`q-${r.task}`} label="Minimum quality (0-1)" value={qm} maxLength={4} inputMode="decimal" disabled={!owner} onChange={(e) => setQm(e.target.value)} />
      <p className="ds-muted ds-xsmall">{r.complex ? "Complex request ceiling" : "Default request ceiling"} · max {r.maxOutputTokens} output tokens · only APPROVED OpenRouter models are offered.</p>
      <Check id={`on-${r.task}`} label="On" checked={en} disabled={!owner} onChange={setEn} />
      {msg && <Done id="admin-ai-route-done">{msg}</Done>}
      {err ? <AiErr e={err} /> : null}
      {owner && <div><Button type="submit" variant="primary" disabled={busy} aria-label={`Save ${agent}`}>Save</Button></div>}
    </form>
  );
}
