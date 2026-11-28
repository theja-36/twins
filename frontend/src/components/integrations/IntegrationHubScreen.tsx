"use client";
import { OwnerFeedPanel } from "./OwnerFeedPanel";
import { BrokerAccountPanel } from "./BrokerAccountPanel";
import { OptionDataPanel } from "./OptionDataPanel";
import { KitePlatformPolicy } from "./KitePlatformPolicy";
/**
 * The Integration Hub. Simple by default: its first view is a heading, a search box, category filters and one card per provider. A card's one action opens that provider's connection
 * wizard, which shows one step at a time. "Connection activity" lists what happened to your connections in plain words.
 *
 * Everything technical is still here, one level down under "Advanced": news sources, the AI workspace, the Integration Expert, open-source modules, provider readiness and data checks,
 * and the operator's platform feeds. Each stays addressable by its #name, so existing links keep working. Everything shown comes from the existing control plane: credentials are
 * write-only, a successful sign-in is never treated as data flowing, and a provider is shown as connectable only when the hub can genuinely configure and test it.
 */
import Link from "next/link";
import { Fragment, useEffect, useState, type ReactNode } from "react";
import { useIntegrationCatalogue, useIntegrationInstances } from "@/api/integrationHooks";
import type { IntegrationInstanceT, IntegrationManifestT } from "@/api/integrationTypes";
import { deriveState } from "@/state/dataState";
import { Banner, Button, PageHead } from "@/ui/primitives";
import { Dialog } from "@/ui/dialog";
import { DataRegion } from "@/ui/state";
import { Section } from "@/components/desk/parts";
import { SourceManager } from "./SourceManager";
import { WebIntelligence } from "./WebIntelligence";
import { TelegramChannels } from "./TelegramChannels";
import { SourceMonitoring } from "./SourceMonitoring";
import { FredPanel, TelegramPanel } from "./ProviderPanels";
import { AiProviderPanel, AiWorkspace } from "./AiWorkspace";
import { ExpertCentre } from "./ExpertCentre";
import { ExpertBrief } from "./ExpertBrief";
import { Marketplace } from "./Marketplace";
import { MarketDataVerification, ProviderReadinessPanel } from "./ProviderReadiness";
import { useLoginCallback } from "./ConnectionSetup";
import { ConnectionWizard } from "./ConnectionWizard";
import { ConnectionActivity } from "./ConnectionActivity";
import { IntegrationCards, ProviderMark, cardRows } from "./IntegrationCards";
import { simpleStatus } from "./hubModel";
import { Figures } from "@/ui/reference";
import { Icon } from "@/ui/icons";
import { EMPTY_CATEGORY_NOTE } from "./hubModel";
import { useHubEvidence } from "./useHubEvidence";
import { Brief, Explain } from "@/ui/primitives";
export { ProvenanceBadge2, SummaryBadge } from "./badges";

const TOOLS = [
  { id: "news", title: "News sources", text: "Feeds and collectors that bring in headlines." },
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
/**
 * 26 Nov 2026 (admin/trader integration correction): the ADMINISTRATOR's platform tools. Their routes answer a trader "not found" on the server (D25, ADR-030), so a trader's hub does not
 * offer them at all: a trader's hub is their own connections (their own Zerodha account), connection activity, the instant diagnosis and the read-only technical details.
 */
const ADMIN_TOOLS: ReadonlySet<ToolId> = new Set<ToolId>(["news", "web", "telegram", "monitoring", "ai", "modules", "kite-policy"]);
export type HubRole = "ADMIN" | "TRADER";
type ViewId = "integrations" | "activity" | "advanced" | ToolId;
const PRIMARY = [{ id: "integrations", title: "Integrations" }, { id: "activity", title: "Connection activity" }, { id: "advanced", title: "Advanced" }] as const;
const viewOf = (hash: string): ViewId => (hash === "#activity" ? "activity" : hash === "#advanced" ? "advanced" : (TOOLS.find((t) => `#${t.id}` === hash)?.id ?? "integrations"));
const tabOf = (v: ViewId): (typeof PRIMARY)[number]["id"] => (v === "integrations" || v === "activity" ? v : "advanced");

/** Integration Hub: provider cards, the connection wizard, connection activity, and the advanced tools one level down. */
const OWNER_ONLY_PROVIDERS: ReadonlySet<string> = new Set(["telegram-signals"]);
export function IntegrationHubScreen({ role }: { role?: HubRole } = {}) {
  const cat = useIntegrationCatalogue(), ins = useIntegrationInstances(), cb = useLoginCallback();
  const [view, setView] = useState<ViewId>("integrations"), [open, setOpen] = useState<{ providerId: string; instanceId: string | null } | null>(null), [info, setInfo] = useState<IntegrationManifestT | null>(null), [briefFor, setBriefFor] = useState("");
  // step 44: the Telegram signals bot is the platform owner's; a trader never sees it (their own chat is linked from Capital & Risk)
  const manifests = (cat.data?.manifests ?? []).filter((x) => role !== "TRADER" || !OWNER_ONLY_PROVIDERS.has(x.id)), instances = ins.data?.instances ?? [], ev = useHubEvidence(instances), secretStore = cat.data?.secretStore.configured ?? false;
  useEffect(() => { const read = () => setView(viewOf(window.location.hash)); read(); window.addEventListener("hashchange", read); return () => window.removeEventListener("hashchange", read); }, []);
  const go = (v: ViewId) => { setView(v); window.history.replaceState(null, "", v === "integrations" ? window.location.pathname : `#${v}`); };
  // a provider sign-in that has just returned names its connection: open it
  const returned = cb.instanceId ? (instances.find((i) => i.id === cb.instanceId) ?? null) : null;
  const target = open ?? (returned ? { providerId: returned.providerId, instanceId: returned.id } : null);
  const m = target ? (manifests.find((x) => x.id === target.providerId) ?? null) : null, inst: IntegrationInstanceT | null = target?.instanceId ? (instances.find((i) => i.id === target.instanceId) ?? null) : null;
  const rows = cardRows(manifests, instances, ev.evidenceFor), briefInst = instances.find((i) => i.id === briefFor) ?? instances[0] ?? null, briefM = briefInst ? (manifests.find((x) => x.id === briefInst.providerId) ?? null) : null;
  const orphans = cat.data ? instances.filter((i) => !manifests.some((x) => x.id === i.providerId)) : []; // a connection whose provider this server no longer offers is still named, never silently dropped
  const feeds = manifests.filter((x) => x.hubSupport !== "FULL"), close = () => setOpen({ providerId: "", instanceId: null });
  const trader = role === "TRADER", tools = trader ? TOOLS.filter((t) => !ADMIN_TOOLS.has(t.id)) : TOOLS, adminOnly = trader && (ADMIN_TOOLS as ReadonlySet<string>).has(view); // a trader who follows an old #link to an administrator tool is told so, and nothing is requested
  const wizard = view === "integrations" && !!m && !!target && target.providerId !== "", tab = tabOf(view), tool = TOOLS.find((t) => t.id === view) ?? null;
  const state = deriveState({ loading: cat.isLoading || ins.isLoading, error: cat.error ?? ins.error, hasData: !!cat.data && !!ins.data, empty: manifests.length === 0, privateRoute: true });
  const region = (children: ReactNode) => <DataRegion state={state} what="integrations" deniedNote="The integration hub is private to a trading account." onRetry={() => { void cat.refetch(); void ins.refetch(); }}>{children}</DataRegion>;
  const providerTools = (i: IntegrationInstanceT): ReactNode => (i.providerId === "kite" ? <Fragment key={`feed-${i.id}`}><BrokerAccountPanel inst={i} /><OwnerFeedPanel inst={i} /><OptionDataPanel inst={i} /></Fragment> : i.providerId === "telegram-intake" ? <TelegramPanel key={`tg-${i.id}`} inst={i} /> : ["openai", "anthropic", "openrouter"].includes(i.providerId) ? <AiProviderPanel key={`ai-${i.id}`} inst={i} /> : i.providerId === "fred-macro" ? <FredPanel key={`fred-${i.id}`} inst={i} /> : null);
  return (
    <>
      <PageHead title="Connect your services" art="integration-hub"><p>Choose a service and follow the steps. Your keys are encrypted and can never be read back.</p></PageHead>
      <div className="grid hub-page">
        {cb.status !== "idle" && <Banner tone={cb.status === "failed" ? "warn" : "info"} label={cb.status === "working" ? "SIGNING IN" : cb.status === "done" ? "SIGNED IN" : "SIGN-IN FAILED"}><span role="status" data-testid="login-callback">{cb.message}</span></Banner>}
        {cat.data && !secretStore && !wizard && <Banner label="STORAGE">Secure credential storage is not configured on this server. Credentials cannot be stored until an administrator provides the encryption key ring.</Banner>}
        {!wizard && cat.data && ins.data && (() => { const sm = rows.filter((r) => r.m.hubSupport === "FULL").map((r) => simpleStatus(r.status)), on = sm.filter((x) => x === "ACTIVE" || x === "VERIFIED" || x === "CONNECTED").length, warn = sm.filter((x) => x === "NEEDS_ATTENTION" || x === "VERIFICATION_NEEDED" || x === "WAITING_FOR_DATA" || x === "BLOCKED").length; return (
          <Figures label="Your connections at a glance" items={[
            { label: "Your connections", value: <span className="num">{instances.length}</span> }, { label: "Working", value: <span className="num">{on}</span>, tone: on ? "pos" : "default" },
            { label: "Need attention", value: <span className="num">{warn}</span>, tone: warn ? "warn" : "default" }, { label: "Services you can connect", value: <span className="num">{sm.length}</span> },
            { label: "Credential storage", value: secretStore ? "ready" : "not set up", tone: secretStore ? "pos" : "warn" },
          ]} />); })()}
        {!wizard && <div className="hub-tabs rhub-tabs" role="tablist" aria-label="Integration hub sections">{PRIMARY.map((t) => <button key={t.id} type="button" role="tab" id={`hub-tab-${t.id}`} className={t.id === "advanced" ? "quiet" : undefined} aria-selected={tab === t.id} aria-controls="hub-panel" onClick={() => go(t.id)}>{t.title}</button>)}</div>}
        <div className="grid" {...(wizard ? {} : { role: "tabpanel", id: "hub-panel", "aria-labelledby": `hub-tab-${tab}` })}>
          {view === "integrations" && (wizard && m ? (
            <ConnectionWizard key={`${m.id}:${inst?.id ?? "new"}`} m={m} inst={inst} secretStore={secretStore} evidence={ev.evidenceFor(inst, m.id)} readiness={ev.readinessFor(m.id)}
              siblings={instances.filter((i) => i.providerId === m.id && i.id !== inst?.id)} takenNames={instances.map((i) => i.name)} tools={inst ? providerTools(inst) : null}
              onClose={close} onCreated={(id) => setOpen({ providerId: m.id, instanceId: id })} onOpen={(id) => setOpen({ providerId: m.id, instanceId: id })} />
          ) : region(<>
            <IntegrationCards rows={rows} onOpen={(mm, i) => setOpen({ providerId: mm.id, instanceId: i?.id ?? null })} />
            {orphans.length > 0 && <p className="small" data-testid="hub-orphans">You also have {orphans.length} connection(s) to a provider this server no longer offers: {orphans.map((i) => `${i.name} (${i.providerName})`).join(", ")}. They cannot be used or changed here.</p>}
          </>))}
          {view === "activity" && region(<ConnectionActivity instances={instances} manifests={manifests} onConnect={() => go("integrations")} />)}
          {view === "advanced" && (
            <>
            <p className="small muted m-0" data-testid="hub-role-note">{trader
              ? "Your connections are yours alone: your own Zerodha account (read-only) and its daily sign-in. Platform sources such as news, websites and Telegram are run by the administrator; what they yield reaches you through TWINS's own distribution."
              : role === "ADMIN" ? "Administrator tools: the platform's shared sources (news, websites, Telegram), their monitoring, AI and the Kite platform policy. Traders never see these, and you never see a trader's own Zerodha account." : ""}</p>
            <ul className="tool-list" data-testid="advanced-tools">
              {tools.map((t, i) => <li key={t.id}><button type="button" className="tool rtool-row" onClick={() => go(t.id)}><span className="rtool-n" aria-hidden="true">[{i < 9 ? `0${i + 1}` : i + 1}]</span><b>{t.title}</b><span className="small muted">{t.text}</span></button></li>)}
            </ul>
            </>
          )}
          {adminOnly && <p className="small" data-testid="hub-admin-only">This is an administrator tool. Your own connections are under Integrations.</p>}
          {tool && <div className="tool-head rpanel-h rtoolbar-h"><button type="button" className="rback" onClick={() => go("advanced")} aria-label="Back to Advanced"><Icon name="back" /></button><span className="rbrand" aria-hidden="true"><b>TWINS</b><i>|</i></span><span className="rkind">{tool.title}</span><span className="xs muted rtool-sub">{tool.text}</span></div>}
          {view === "news" && !adminOnly && <SourceManager />}
          {view === "web" && !adminOnly && <WebIntelligence />}
          {view === "telegram" && !adminOnly && <TelegramChannels />}
          {view === "monitoring" && !adminOnly && <SourceMonitoring />}
          {view === "ai" && !adminOnly && <AiWorkspace />}
          {view === "expert" && <>
            <Section id="ih-x" title="Instant diagnosis">
              <div className="grid">
                <Explain className="small m-0">Pick a connection to see what is wrong with it and what to do next. No AI model is called and nothing is changed.</Explain>
                {instances.length === 0 ? <p className="small muted" data-testid="brief-none">You have no connections yet. Connect a service first.</p> : <>
                  <div className="field"><label htmlFor="brief-conn">Connection</label><select id="brief-conn" className="input" value={briefInst?.id ?? ""} onChange={(e) => setBriefFor(e.target.value)}>{instances.map((i) => <option key={i.id} value={i.id}>{i.name} · {i.providerName}</option>)}</select></div>
                  {briefInst && briefM && <ExpertBrief full m={briefM} inst={briefInst} evidence={ev.evidenceFor(briefInst, briefM.id)} secretStore={secretStore} readiness={ev.readinessFor(briefM.id)} />}
                </>}
              </div>
            </Section>
            {!trader && <ExpertCentre />}
          </>}
          {view === "modules" && !adminOnly && <Marketplace />}
          {view === "kite-policy" && !adminOnly && <KitePlatformPolicy manifest={manifests.find((x) => x.id === "kite") ?? null} kiteLogin={instances.find((i) => i.providerId === "kite" && i.login)?.login ?? undefined} />}
          {view === "details" && <><ProviderReadinessPanel /><MarketDataVerification instances={instances} /></>}
          {view === "feeds" && (
            <Section id="ih-f" title="Platform feeds">
              <div className="grid" data-testid="platform-feeds">
                <Explain className="small m-0">The operator runs these for every user. They cannot be connected from a browser; their real status is on <Link href="/providers">Data Providers</Link>.</Explain>
                {feeds.length === 0 ? <p className="small muted">This server lists no platform feeds.</p> : (
                  <ul className="tool-list">{feeds.map((f) => <li key={f.id} className="feed" data-testid={`provider-card-${f.id}`} data-status="OPERATOR_MANAGED"><ProviderMark m={f} /><span><b>{f.name}</b><span className="small muted">Managed by the operator</span></span><Button onClick={() => setInfo(f)}>How it is set up<span className="sr"> for {f.name}</span></Button></li>)}</ul>
                )}
                {(["NOTIFY", "HISTORICAL"] as const).map((c) => { const n = EMPTY_CATEGORY_NOTE[c]; return n ? <div key={c} className="small mb-2" data-testid={`hub-empty-${c}`}><Brief>{n.text}</Brief>{n.href && n.link ? <> <Link href={n.href}>{n.link}</Link></> : null}</div> : null; })}
              </div>
            </Section>
          )}
        </div>
      </div>
      <Dialog open={info !== null} onClose={() => setInfo(null)} title={info ? `How ${info.name} is set up` : ""}>
        {info && <><p>The hub cannot connect this provider from the browser: its secrets or login are managed at deployment level. The operator does this outside the hub:</p><ol className="small">{info.externalSteps.map((s) => <li key={s}>{s}</li>)}</ol><p className="xs muted">{info.licensingNote}</p>{info.docUrl && <p className="xs"><a href={info.docUrl} target="_blank" rel="noopener noreferrer">Provider documentation</a></p>}<p className="xs">Its real status is on <Link href="/providers">Data Providers</Link>.</p></>}
      </Dialog>
    </>
  );
}
