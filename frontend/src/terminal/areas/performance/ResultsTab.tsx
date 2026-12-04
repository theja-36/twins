"use client";
/**
 * Performance · Results (replaces classic PerformanceScreen) and the exported InsightsTab (classic InsightsScreen's capabilities).
 *
 * One analytics section at a time, so opening a tab makes ONE analytics request; the section is chosen with `?section=` (an unknown value falls back to the overview) and switching replaces
 * the URL. The section BODIES are the classic analytics sections (src/components/insights/*) embedded inside a Panel as a documented interim (NOTES.md: PARTIAL): they carry the strict
 * analytics schemas, the snapshot/provenance bar, FIXTURE labels, "Not computed" metrics with sample sizes and definitions, and the stale/partial/empty/error states. Re-implementing them
 * would duplicate eleven metric renderers; nothing in them writes.
 */
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import type { ComponentType } from "react";
import { OutcomesSection } from "@/components/insights/OutcomesSection";
import { OverviewSection, StrategiesSection } from "@/components/insights/PerformanceSections";
import { AgentsSection, ChannelsSection, DecisionsSection, IndependentSection } from "@/components/insights/PipelineSections";
import { CalibrationSection, DataQualitySection, DriftSection } from "@/components/insights/ReliabilitySections";
import { InsightsSection } from "@/components/insights/InsightsSection";
import { Badge, Callout, Panel, TabPanel, Tabs } from "@/ds/components";

interface Section { id: string; label: string; about: string; Body: ComponentType }
export const PERFORMANCE_SECTIONS: readonly Section[] = [
  { id: "overview", label: "Overview", about: "Win rate, expectancy and net result of your closed paper trades, by outcome group.", Body: OverviewSection },
  { id: "outcomes", label: "Outcomes", about: "Every recorded outcome, as stored.", Body: OutcomesSection },
  { id: "strategies", label: "Strategies", about: "The same figures by strategy, version, instrument, timeframe, regime and exit.", Body: StrategiesSection },
  { id: "decisions", label: "Decisions", about: "How the decisions on your account were made and how they ended.", Body: DecisionsSection },
];
export const INSIGHT_SECTIONS: readonly Section[] = [
  { id: "overview", label: "Overview", about: "Win rate, expectancy and net result of your closed paper trades, by outcome group.", Body: OverviewSection },
  { id: "strategies", label: "Strategies", about: "The same figures by strategy, version, instrument, timeframe, regime and exit.", Body: StrategiesSection },
  { id: "channels", label: "Channels", about: "How the Telegram channels' claims turned out.", Body: ChannelsSection },
  { id: "independent", label: "Independent", about: "How the independent scanner's candidates turned out.", Body: IndependentSection },
  { id: "agents", label: "Agents", about: "How each research agent's verdicts matched outcomes.", Body: AgentsSection },
  { id: "decisions", label: "Decisions", about: "How the decisions on your account were made and how they ended.", Body: DecisionsSection },
  { id: "drift", label: "Drift", about: "Whether recent results differ from the longer record.", Body: DriftSection },
  { id: "data-quality", label: "Data quality", about: "Gaps, staleness and fixture data behind the figures.", Body: DataQualitySection },
  { id: "calibration", label: "Calibration", about: "Whether stated confidence matched what happened.", Body: CalibrationSection },
  { id: "outcomes", label: "Outcomes", about: "Every recorded outcome, as stored.", Body: OutcomesSection },
  { id: "insights", label: "Insights", about: "Findings proposed for a person to review; they change nothing.", Body: InsightsSection },
];

/** One section at a time from `?section=`; the tab ids are prefixed so they never collide with the area's own tabs. */
function SectionTabs({ sections, prefix, label }: { sections: readonly Section[]; prefix: string; label: string }) {
  const router = useRouter(), path = usePathname() ?? "", params = useSearchParams();
  const first = sections[0], cur = sections.find((s) => s.id === params?.get("section")) ?? first;
  const change = (tabId: string) => {
    const id = tabId.slice(prefix.length + 1), next = new URLSearchParams(params?.toString() ?? "");
    if (id === first?.id) next.delete("section"); else next.set("section", id);
    const qs = next.toString(); router.replace(qs ? `${path}?${qs}` : path, { scroll: false });
  };
  if (!cur) return null;
  const Body = cur.Body;
  return (
    <>
      <Tabs label={label} value={`${prefix}-${cur.id}`} onChange={change} tabs={sections.map((s) => ({ id: `${prefix}-${s.id}`, label: s.label }))} />
      <TabPanel id={`${prefix}-${cur.id}`}>
        <Panel title={cur.label} meta={<span className="ds-small ds-muted">{cur.about}</span>}>
          <div data-testid="insights-body"><Body /></div>
        </Panel>
      </TabPanel>
    </>
  );
}

export function ResultsTab() {
  return (
    <div className="ds-grid">
      <div className="ds-status"><Badge tone="info">PAPER</Badge><Badge>LIVE PERFORMANCE UNAVAILABLE</Badge></div>
      <Callout tone="info"><span data-testid="perf-about"><strong>About these results.</strong> Paper only: simulated trading, and figures marked “Contains test data” come from synthetic fixtures, labelled where it is. Not live performance: no real-money or live-market result is shown. Per user: results are for your whole user, not for one account (the analytics routes ignore the account). Not linked to decisions: outcomes carry no decision id, so an outcome is not linked to a decision here.</span></Callout>
      <SectionTabs sections={PERFORMANCE_SECTIONS} prefix="perf" label="Performance sections" />
      <p className="ds-small ds-muted">Positions and orders are on <Link href="/paper">Orders &amp; fills</Link>. Hypothetical results of decisions not taken are on the What if tab, never part of these results.</p>
    </div>
  );
}

/** Learning & Insights for a TRADER: the eleven classic analytics sections, one at a time. Advisory only: nothing here changes a setting, a strategy or a trade. */
export function InsightsTab() {
  return (
    <div className="ds-grid">
      <div className="ds-status"><Badge>Advisory</Badge><Badge tone="info">PAPER</Badge><Badge>LIVE ANALYTICS UNAVAILABLE</Badge></div>
      <Callout tone="warn"><span>PAPER only. Every figure here comes from simulated paper trading, and figures marked “Contains test data” come from synthetic fixtures. None of it is live-market performance, and nothing on this page changes any setting.</span></Callout>
      <SectionTabs sections={INSIGHT_SECTIONS} prefix="ins" label="Analytics sections" />
    </div>
  );
}
