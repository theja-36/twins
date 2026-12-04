"use client";
/**
 * ADMIN · Intelligence (terminal). One area for what the platform knows about the market and the Telegram channels, replacing five classic screens, one per tab:
 * Market (/market), Telegram channels (/channels), Signal intelligence (/quant/signals), Historical signals (/quant/knowledge) and Message labels (/admin/message-labels).
 * The tab opens from the path and a tab switch replaces the URL with that tab's path, so every former address still deep-links. Tabs are filtered with the registry's canView.
 * Every read and write goes through the classic screens' own hooks (see NOTES.md); no risk, execution, paper or live behaviour is touched.
 */
import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import type { PublicUser } from "@twins/api-contracts";
import { canView, findScreen } from "@/nav/registry";
import { EmptyState, PageHeader, TabPanel, Tabs } from "@/ds/components";
import { MarketTab } from "./MarketTab";
import { ChannelsTab } from "./ChannelsTab";
import { SignalsTab } from "./SignalsTab";
import { KnowledgeTab } from "./KnowledgeTab";
import { LabelsTab } from "./LabelsTab";
import "./intelligence.css";

export const PATHS = ["/market", "/channels", "/quant/signals", "/quant/knowledge", "/admin/message-labels"];
type Tab = "market" | "channels" | "signals" | "knowledge" | "labels";
const TABS: ReadonlyArray<{ id: Tab; label: string; path: string; subtitle: string }> = [
  { id: "market", label: "Market", path: "/market", subtitle: "Market regime, option chain, volatility, channel health, scans and candidates, each from the feed's last snapshot with its time. Nothing streams." },
  { id: "channels", label: "Telegram channels", path: "/channels", subtitle: "What each live channel claimed and what the candidacy pipeline did with it. Read-only; claims are never results and no channel is ranked." },
  { id: "signals", label: "Signal intelligence", path: "/quant/signals", subtitle: "Reconstruct a channel history you own into signals and replay them against market data. Research only." },
  { id: "knowledge", label: "Historical signals", path: "/quant/knowledge", subtitle: "What replayed channel histories teach, checked out of sample, and which model the research agents may cite. Research only." },
  { id: "labels", label: "Message labels", path: "/admin/message-labels", subtitle: "How often the Telegram message-typing rules agree with a person, on a sample nobody chose by hand." },
];
const tabFor = (path: string): Tab => TABS.find((t) => t.path === path)?.id ?? "market";

export function IntelligenceArea({ user, path }: { user: PublicUser; path: string }) {
  const router = useRouter();
  const visible = useMemo(() => TABS.filter((t) => { const s = findScreen(t.path); return !!s && canView(user.role, s); }), [user.role]);
  const [tab, setTab] = useState<Tab>(() => tabFor(path));
  useEffect(() => { setTab(tabFor(path)); }, [path]);
  const current = visible.find((t) => t.id === tab) ?? visible[0];
  const change = (id: Tab) => { const t = TABS.find((x) => x.id === id); setTab(id); if (t && t.path !== path) router.replace(t.path); };
  if (!current) return <><PageHeader title="Intelligence" /><EmptyState title="Not available to your role">None of the Intelligence sections is open to your role.</EmptyState></>;
  return (
    <div className="intelligence">
      <PageHeader title="Intelligence" subtitle={current.subtitle} />
      <Tabs label="Intelligence sections" value={current.id} onChange={change} tabs={visible.map((t) => ({ id: t.id, label: t.label }))} />
      <TabPanel id={current.id}>
        <div className="intelligence-stack intelligence-tab">
          {current.id === "market" && <MarketTab />}
          {current.id === "channels" && <ChannelsTab />}
          {current.id === "signals" && <SignalsTab />}
          {current.id === "knowledge" && <KnowledgeTab />}
          {current.id === "labels" && <LabelsTab />}
        </div>
      </TabPanel>
    </div>
  );
}
