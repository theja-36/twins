"use client";
/**
 * Integrations · Hub (terminal). Simple by default, like the classic Integration Hub (src/components/integrations/IntegrationHubScreen.tsx):
 *  - first view: your connections at a glance, a search box, category filters and one card per provider the hub can drive. A card shows five things only: mark, name, one sentence,
 *    the status of YOUR connection and one action;
 *  - "Connection activity" and "Advanced" are one click away; Advanced holds the technical and administrator tools.
 *
 * Status honesty: a card's status is computed by the classic presentation model (`hubStatus` → `simpleStatus`) from the server's own facts and evidence (`useHubEvidence`): Verified only when the
 * server recorded real data with the credential stored now; a simulated provider is never Verified. Nothing here invents a state.
 *
 * The connection wizard (credentials, provider sign-in, test, verify, turn on, disconnect) is the classic `ConnectionWizard`, embedded in a Drawer with exactly the props the classic hub passes:
 * same hooks, same bodies, same validation. Credentials stay write-only (password fields, sent once, never read back). PARTIAL: see NOTES.md.
 */
import Link from "next/link";
import { Fragment, useEffect, useState, type ReactNode } from "react";
import { useIntegrationCatalogue, useIntegrationInstances } from "@/api/integrationHooks";
import type { IntegrationInstanceT, IntegrationManifestT } from "@/api/integrationTypes";
import { Async, Badge, Button, Callout, Drawer, EmptyState, KeyValue, Metric, Metrics, Panel, SearchInput, SelectField, Tabs, TabPanel } from "@/ds/components";
import { useLoginCallback } from "@/components/integrations/ConnectionSetup";
import { ConnectionWizard } from "@/components/integrations/ConnectionWizard";
import { ConnectionActivity } from "@/components/integrations/ConnectionActivity";
import { cardRows, type CardRow } from "@/components/integrations/IntegrationCards";
import { useHubEvidence } from "@/components/integrations/useHubEvidence";
import { EMPTY_CATEGORY_NOTE, HUB_CATEGORIES, SHORT_REASON, SIMPLE_TEXT, cardAction, guideFor, simpleStatus, type HubCategoryId, type HubStatus } from "@/components/integrations/hubModel";
import { BrokerAccountPanel } from "@/components/integrations/BrokerAccountPanel";
import { OwnerFeedPanel } from "@/components/integrations/OwnerFeedPanel";
import { OptionDataPanel } from "@/components/integrations/OptionDataPanel";
import { FredPanel, TelegramPanel } from "@/components/integrations/ProviderPanels";
import { AiProviderPanel, AiWorkspace } from "@/components/integrations/AiWorkspace";
import { SourceManager } from "@/components/integrations/SourceManager";
import { WebIntelligence } from "@/components/integrations/WebIntelligence";
import { TelegramChannels } from "@/components/integrations/TelegramChannels";
import { SourceMonitoring } from "@/components/integrations/SourceMonitoring";
import { ExpertCentre } from "@/components/integrations/ExpertCentre";
import { ExpertBrief } from "@/components/integrations/ExpertBrief";
import { Marketplace } from "@/components/integrations/Marketplace";
import { MarketDataVerification, ProviderReadinessPanel } from "@/components/integrations/ProviderReadiness";
import { KitePlatformPolicy } from "@/components/integrations/KitePlatformPolicy";
import { Classic, toneOfCls } from "./parts";

export type HubRole = "ADMIN" | "TRADER";
const TOOLS = [
  { id: "news", title: "News sources", text: "Feeds and collectors that bring in headlines, with their approval lifecycle (RSS and websites)." },
  { id: "web", title: "Web intelligence", text: "Your own crawler for public websites, with approved rules." },
  { id: "telegram", title: "Telegram channels", text: "Signal channels and news channels read by your Telegram account." },
  { id: "monitoring", title: "Source monitoring", text: "Every source's health, volume and errors, from the real records." },
  { id: "ai", title: "AI workspace", text: "Run advisory AI tasks with approved models." },
  { id: "expert", title: "Integration Expert", text: "A plain-language diagnosis of any connection." },
  { id: "modules", title: "Open-source modules", text: "Optional analysis modules you can install." },
  { id: "details", title: "Technical details", text: "Provider readiness and market-data checks." },
  { id: "feeds", title: "Platform feeds", text: "Data feeds the operator runs for everyone." },
  { id: "kite-policy", title: "Kite platform policy", text: "How Zerodha Kite works for every trader: read-only, one app per trader, the daily token." },
] as const;
type ToolId = (typeof TOOLS)[number]["id"];
/** The administrator's platform tools. Their routes answer a trader "not found" on the server, so a trader's hub does not offer them (same rule as the classic hub). */
const ADMIN_TOOLS: ReadonlySet<string> = new Set<ToolId>(["news", "web", "telegram", "monitoring", "ai", "modules", "kite-policy"]);
/** The Telegram signals bot is the platform owner's: a trader never sees it. */
const OWNER_ONLY_PROVIDERS: ReadonlySet<string> = new Set(["telegram-signals"]);
type Section = "services" | "activity" | "advanced";
const sectionOfHash = (h: string): { section: Section; tool: ToolId | null } => {
  if (h === "#activity") return { section: "activity", tool: null };
  if (h === "#advanced") return { section: "advanced", tool: null };
  const t = TOOLS.find((x) => `#${x.id}` === h); return t ? { section: "advanced", tool: t.id } : { section: "services", tool: null };
};

/** The simple status a person reads first, as a badge with text (never colour alone). */
export function SimpleBadge({ status }: { status: HubStatus }) {
  const s = simpleStatus(status), t = SIMPLE_TEXT[s];
  return <span data-simple-status={s} title={SHORT_REASON[status]}><Badge tone={toneOfCls(t.cls)}>{t.label}</Badge></span>;
}

function Card({ r, onOpen }: { r: CardRow; onOpen: (r: CardRow) => void }) {
  const g = guideFor(r.m), action = cardAction(r.status);
  return (
    <li className="int-card" data-testid={`provider-card-${r.m.id}`} data-status={r.status} data-simple={simpleStatus(r.status)}>
      <div className="int-card-head"><span className="int-mark" aria-hidden>{g.mark}</span><h3 className="int-card-title">{r.m.name}</h3></div>
      <p className="int-card-text">{g.purpose}</p>
      <div className="int-card-foot">
        <span className="ds-status"><SimpleBadge status={r.status} />{r.m.testOnly && <Badge tone="warn">Simulated</Badge>}{r.all.length > 1 && <span className="ds-muted ds-xsmall">{r.all.length} connections</span>}</span>
        <Button size="sm" variant={action === "Manage" ? "default" : "primary"} onClick={() => onOpen(r)} aria-label={`${action} ${r.m.name}`}>{action}</Button>
      </div>
    </li>
  );
}

function Services({ rows, onOpen }: { rows: readonly CardRow[]; onOpen: (r: CardRow) => void }) {
  const [q, setQ] = useState(""), [cat, setCat] = useState<HubCategoryId | "ALL">("ALL");
  const mine = rows.filter((r) => r.m.hubSupport === "FULL"), text = q.trim().toLowerCase(), cats = HUB_CATEGORIES.filter((c) => mine.some((r) => r.category === c.id));
  const ordered = [...mine.filter((r) => r.lead !== null), ...mine.filter((r) => r.lead === null)]; // your own connections first
  const shown = ordered.filter((r) => (cat === "ALL" || r.category === cat) && (text === "" || `${r.m.name} ${guideFor(r.m).purpose} ${HUB_CATEGORIES.find((c) => c.id === r.category)?.title ?? ""}`.toLowerCase().includes(text)));
  return (
    <div className="int-stack" data-testid="integration-marketplace">
      <div className="ds-toolbar">
        <SearchInput label="Search integrations" value={q} onChange={(e) => setQ(e.target.value)} />
        <div className="ds-toolbar" role="group" aria-label="Filter by category">
          <Button size="sm" variant={cat === "ALL" ? "primary" : "default"} aria-pressed={cat === "ALL"} onClick={() => setCat("ALL")}>All</Button>
          {cats.map((c) => <Button key={c.id} size="sm" variant={cat === c.id ? "primary" : "default"} aria-pressed={cat === c.id} onClick={() => setCat(c.id)}>{c.short}</Button>)}
        </div>
      </div>
      <p className="ds-sr" role="status" data-testid="hub-count">{shown.length} of {mine.length} services shown.</p>
      {mine.length === 0 ? <EmptyState title="No service can be connected from the hub">This server lists no provider the hub can configure and test.</EmptyState>
        : shown.length === 0 ? <EmptyState title="No service matches" action={<Button size="sm" onClick={() => { setQ(""); setCat("ALL"); }}>Clear the filters</Button>} />
        : <ul className="int-cards" aria-label="Services">{shown.map((r) => <Card key={r.m.id} r={r} onOpen={onOpen} />)}</ul>}
    </div>
  );
}

export function HubTab({ role }: { role: HubRole }) {
  const cat = useIntegrationCatalogue(), ins = useIntegrationInstances(), cb = useLoginCallback(), trader = role === "TRADER";
  const manifests = (cat.data?.manifests ?? []).filter((x) => !trader || !OWNER_ONLY_PROVIDERS.has(x.id)), instances = ins.data?.instances ?? [], ev = useHubEvidence(instances), secretStore = cat.data?.secretStore.configured ?? false;
  const [section, setSection] = useState<Section>("services"), [tool, setTool] = useState<ToolId | null>(null);
  const [open, setOpen] = useState<{ providerId: string; instanceId: string | null } | null>(null), [info, setInfo] = useState<IntegrationManifestT | null>(null), [briefFor, setBriefFor] = useState("");
  // old links such as /integrations#news or #activity keep working
  useEffect(() => { const s = sectionOfHash(window.location.hash); setSection(s.section); setTool(s.tool); }, []);
  const go = (s: Section, t: ToolId | null = null) => { setSection(s); setTool(t); window.history.replaceState(null, "", t ? `#${t}` : s === "services" ? window.location.pathname : `#${s}`); };
  // a provider sign-in that has just returned names its connection: open it (classic behaviour)
  const returned = cb.instanceId ? (instances.find((i) => i.id === cb.instanceId) ?? null) : null;
  const target = open ?? (returned ? { providerId: returned.providerId, instanceId: returned.id } : null);
  const m = target && target.providerId ? (manifests.find((x) => x.id === target.providerId) ?? null) : null, inst: IntegrationInstanceT | null = target?.instanceId ? (instances.find((i) => i.id === target.instanceId) ?? null) : null;
  const close = () => setOpen({ providerId: "", instanceId: null });
  const rows = cardRows(manifests, instances, ev.evidenceFor), orphans = cat.data ? instances.filter((i) => !manifests.some((x) => x.id === i.providerId)) : [];
  const feeds = manifests.filter((x) => x.hubSupport !== "FULL"), tools = trader ? TOOLS.filter((t) => !ADMIN_TOOLS.has(t.id)) : TOOLS, adminOnly = trader && tool !== null && ADMIN_TOOLS.has(tool);
  const toolMeta = tool ? TOOLS.find((t) => t.id === tool) ?? null : null;
  const providerTools = (i: IntegrationInstanceT): ReactNode => (i.providerId === "kite" ? <Fragment key={`feed-${i.id}`}><BrokerAccountPanel inst={i} /><OwnerFeedPanel inst={i} /><OptionDataPanel inst={i} /></Fragment> : i.providerId === "telegram-intake" ? <TelegramPanel key={`tg-${i.id}`} inst={i} /> : ["openai", "anthropic", "openrouter"].includes(i.providerId) ? <AiProviderPanel key={`ai-${i.id}`} inst={i} /> : i.providerId === "fred-macro" ? <FredPanel key={`fred-${i.id}`} inst={i} /> : null);
  const both = { isLoading: cat.isLoading || ins.isLoading, error: cat.error ?? ins.error, data: cat.data && ins.data ? true : undefined, refetch: () => { void cat.refetch(); void ins.refetch(); } };
  const full = rows.filter((r) => r.m.hubSupport === "FULL").map((r) => simpleStatus(r.status));
  const working = full.filter((x) => x === "ACTIVE" || x === "VERIFIED" || x === "CONNECTED").length, attention = full.filter((x) => x === "NEEDS_ATTENTION" || x === "VERIFICATION_NEEDED" || x === "WAITING_FOR_DATA" || x === "BLOCKED").length;
  const briefInst = instances.find((i) => i.id === briefFor) ?? instances[0] ?? null, briefM = briefInst ? (manifests.find((x) => x.id === briefInst.providerId) ?? null) : null;
  return (
    <div className="int-stack">
      {cb.status !== "idle" && <Callout tone={cb.status === "failed" ? "warn" : "info"}><span role="status" data-testid="login-callback"><strong>{cb.status === "working" ? "Signing in. " : cb.status === "done" ? "Signed in. " : "Sign-in failed. "}</strong>{cb.message}</span></Callout>}
      {cat.data && !secretStore && <Callout tone="warn">Secure credential storage is not configured on this server. Credentials cannot be stored until an administrator provides the encryption key ring.</Callout>}
      {cat.data && ins.data && (
        <Metrics label="Your connections at a glance">
          <Metric label="Your connections" value={String(instances.length)} source="Integration instances (server)" />
          <Metric label="Working" value={String(working)} source="Connection status from server facts" sub="Active, verified or connected" />
          <Metric label="Need attention" value={String(attention)} source="Connection status from server facts" />
          <Metric label="Services you can connect" value={String(full.length)} source="Integration catalogue (server)" />
          <Metric label="Credential storage" value={secretStore ? "Ready" : "Not set up"} source="Integration catalogue: secret store" />
        </Metrics>
      )}
      <Tabs label="Integration hub sections" value={section} onChange={(s) => go(s)} tabs={[{ id: "services", label: "Integrations" }, { id: "activity", label: "Connection activity" }, { id: "advanced", label: "Advanced" }]} />
      <TabPanel id={section}>
        {section === "services" && (
          <Async q={both} isEmpty={() => manifests.length === 0} empty={<EmptyState title="No integrations are offered">This server lists no provider.</EmptyState>}>{() => (
            <>
              <Services rows={rows} onOpen={(r) => setOpen({ providerId: r.m.id, instanceId: r.lead?.id ?? null })} />
              {orphans.length > 0 && <p className="ds-small" data-testid="hub-orphans">You also have {orphans.length} connection(s) to a provider this server no longer offers: {orphans.map((i) => `${i.name} (${i.providerName})`).join(", ")}. They cannot be used or changed here.</p>}
            </>
          )}</Async>
        )}
        {section === "activity" && <Async q={both}>{() => <Classic title="Connection activity" note="What happened to your connections, newest first."><ConnectionActivity instances={instances} manifests={manifests} onConnect={() => go("services")} /></Classic>}</Async>}
        {section === "advanced" && !tool && (
          <Panel title="Advanced" meta={trader ? "Your own tools" : "Administrator tools"} flush>
            <p className="int-pad ds-muted ds-small" data-testid="hub-role-note">{trader
              ? "Your connections are yours alone: your own Zerodha account (read-only) and its daily sign-in. Platform sources such as news, websites and Telegram are run by the administrator; what they yield reaches you through TWINS's own distribution."
              : "Administrator tools: the platform's shared sources (news, websites, Telegram), their monitoring, AI and the Kite platform policy. Traders never see these, and you never see a trader's own Zerodha account."}</p>
            <ul className="ds-list" data-testid="advanced-tools">{tools.map((t) => (
              <li key={t.id}><div className="ds-list-main"><div className="ds-list-title">{t.title}</div><div className="ds-list-sub">{t.text}</div></div><Button size="sm" onClick={() => go("advanced", t.id)} aria-label={`Open ${t.title}`}>Open</Button></li>
            ))}</ul>
          </Panel>
        )}
        {section === "advanced" && tool && (
          <div className="int-stack">
            <div className="ds-toolbar"><Button size="sm" variant="ghost" onClick={() => go("advanced")}>Back to Advanced</Button>{toolMeta && <span className="ds-muted ds-small">{toolMeta.title}: {toolMeta.text}</span>}</div>
            {adminOnly ? <Callout><span data-testid="hub-admin-only">This is an administrator tool. Your own connections are under Integrations.</span></Callout> : <>
              {tool === "news" && <Classic title="News sources"><SourceManager /></Classic>}
              {tool === "web" && <Classic title="Web intelligence"><WebIntelligence /></Classic>}
              {tool === "telegram" && <Classic title="Telegram channels"><TelegramChannels /></Classic>}
              {tool === "monitoring" && <Classic title="Source monitoring"><SourceMonitoring /></Classic>}
              {tool === "ai" && <Classic title="AI workspace"><AiWorkspace /></Classic>}
              {tool === "modules" && <Classic title="Open-source modules"><Marketplace /></Classic>}
              {tool === "kite-policy" && <Classic title="Kite platform policy"><KitePlatformPolicy manifest={manifests.find((x) => x.id === "kite") ?? null} kiteLogin={instances.find((i) => i.providerId === "kite" && i.login)?.login ?? undefined} /></Classic>}
              {tool === "details" && <Classic title="Technical details"><ProviderReadinessPanel /><MarketDataVerification instances={instances} /></Classic>}
              {tool === "expert" && (
                <Panel title="Instant diagnosis" meta="No AI model is called and nothing is changed.">
                  {instances.length === 0 ? <EmptyState title="You have no connections yet"><span data-testid="brief-none">Connect a service first.</span></EmptyState> : <div className="int-stack">
                    <SelectField id="brief-conn" label="Connection" value={briefInst?.id ?? ""} onChange={(e) => setBriefFor(e.target.value)} options={instances.map((i) => ({ value: i.id, label: `${i.name} · ${i.providerName}` }))} />
                    {briefInst && briefM && <div className="int-classic-body"><ExpertBrief full m={briefM} inst={briefInst} evidence={ev.evidenceFor(briefInst, briefM.id)} secretStore={secretStore} readiness={ev.readinessFor(briefM.id)} /></div>}
                  </div>}
                </Panel>
              )}
              {tool === "expert" && !trader && <Classic title="Integration Expert"><ExpertCentre /></Classic>}
              {tool === "feeds" && (
                <Panel title="Platform feeds" meta="Run by the operator for every user" flush>
                  <p className="int-pad ds-muted ds-small">They cannot be connected from a browser; their real status is on <Link href="/providers">Data providers</Link>.</p>
                  <div data-testid="platform-feeds">
                    {feeds.length === 0 ? <EmptyState title="This server lists no platform feeds" /> : (
                      <ul className="ds-list">{feeds.map((f) => (
                        <li key={f.id} data-testid={`provider-card-${f.id}`} data-status="OPERATOR_MANAGED"><span className="int-mark" aria-hidden>{guideFor(f).mark}</span><div className="ds-list-main"><div className="ds-list-title">{f.name}</div><div className="ds-list-sub">Managed by the operator</div></div>
                          <Button size="sm" onClick={() => setInfo(f)} aria-label={`How it is set up for ${f.name}`}>How it is set up</Button></li>
                      ))}</ul>
                    )}
                    {(["NOTIFY", "HISTORICAL"] as const).map((c) => { const n = EMPTY_CATEGORY_NOTE[c]; return n ? <p key={c} className="int-pad ds-small" data-testid={`hub-empty-${c}`}>{n.text}{n.href && n.link ? <> <Link href={n.href}>{n.link}</Link></> : null}</p> : null; })}
                  </div>
                </Panel>
              )}
            </>}
          </div>
        )}
      </TabPanel>
      <Drawer open={!!m && !!target} title={m ? (inst ? `${inst.name} · ${inst.providerName}` : `Connect ${m.name}`) : ""} onClose={close}>
        {m && target && (
          <div className="int-classic-body" data-testid="hub-wizard">
            <ConnectionWizard key={`${m.id}:${inst?.id ?? "new"}`} m={m} inst={inst} secretStore={secretStore} evidence={ev.evidenceFor(inst, m.id)} readiness={ev.readinessFor(m.id)}
              siblings={instances.filter((i) => i.providerId === m.id && i.id !== inst?.id)} takenNames={instances.map((i) => i.name)} tools={inst ? providerTools(inst) : null}
              onClose={close} onCreated={(id) => setOpen({ providerId: m.id, instanceId: id })} onOpen={(id) => setOpen({ providerId: m.id, instanceId: id })} />
          </div>
        )}
      </Drawer>
      <Drawer open={info !== null} title={info ? `How ${info.name} is set up` : ""} onClose={() => setInfo(null)}>
        {info && <>
          <p>The hub cannot connect this provider from the browser: its secrets or login are managed at deployment level. The operator does this outside the hub:</p>
          <ol className="int-steps">{info.externalSteps.map((s) => <li key={s}>{s}</li>)}</ol>
          <KeyValue rows={[["Licence", info.licensingNote], ["Documentation", info.docUrl ? <a key="d" href={info.docUrl} target="_blank" rel="noopener noreferrer">Provider documentation</a> : null], ["Real status", <Link key="p" href="/providers">Data providers</Link>]]} />
        </>}
      </Drawer>
    </div>
  );
}
