"use client";
import { usePathname, useSearchParams } from "next/navigation";
import { PageHead } from "@/ui/primitives";
import { FilterLinks, Note, RefToolbar, RSection } from "@/ui/reference";
import { ProvenanceBadge } from "@/ui/badges";
import { SectionMount } from "./guard";
import { OverviewSection, StrategiesSection } from "./PerformanceSections";
import { AgentsSection, ChannelsSection, DecisionsSection, IndependentSection } from "./PipelineSections";
import { CalibrationSection, DataQualitySection, DriftSection } from "./ReliabilitySections";
import { OutcomesSection } from "./OutcomesSection";
import { InsightsSection } from "./InsightsSection";

export const SECTIONS = [
  { id: "overview", label: "Overview", Body: OverviewSection }, { id: "strategies", label: "Strategies", Body: StrategiesSection }, { id: "channels", label: "Channels", Body: ChannelsSection },
  { id: "independent", label: "Independent", Body: IndependentSection }, { id: "agents", label: "Agents", Body: AgentsSection }, { id: "decisions", label: "Decisions", Body: DecisionsSection },
  { id: "drift", label: "Drift", Body: DriftSection }, { id: "data-quality", label: "Data quality", Body: DataQualitySection }, { id: "calibration", label: "Calibration", Body: CalibrationSection },
  { id: "outcomes", label: "Outcomes", Body: OutcomesSection }, { id: "insights", label: "Insights", Body: InsightsSection },
] as const;

/** What each section answers, in one line, and its icon (Phase 4 reference layout). */
const ABOUT: Record<string, [string, string]> = {
  overview: ["bars", "Win rate, expectancy and net result of your closed paper trades, by outcome group."], strategies: ["book", "The same figures by strategy, version, instrument, timeframe, regime and exit."],
  channels: ["send", "How the Telegram channels' claims turned out."], independent: ["target", "How the independent scanner's candidates turned out."], agents: ["brain", "How each research agent's verdicts matched outcomes."],
  decisions: ["decide", "How the decisions on your account were made and how they ended."], drift: ["trend", "Whether recent results differ from the longer record."], "data-quality": ["source", "Gaps, staleness and fixture data behind the figures."],
  calibration: ["gauge", "Whether stated confidence matched what happened."], outcomes: ["history", "Every recorded outcome, as stored."], insights: ["bulb", "Findings proposed for a person to review; they change nothing."],
};

/** Learning & Insights: one section at a time, so opening the page makes ONE analytics request (each section is its own read; switching back reuses the cache). Private to the trader; the server page never mounts this for an administrator. */
export function InsightsScreen() {
  const path = usePathname(), params = useSearchParams(), current = SECTIONS.find((s) => s.id === params.get("section")) ?? SECTIONS[0];
  const Body = current.Body, n = SECTIONS.findIndex((s) => s.id === current.id) + 1, [icon, about] = ABOUT[current.id] ?? ["bars", ""];
  return (
    <>
      <PageHead eyebrow="Research workspace" title="Learning & Insights" subtitle="What your recorded evidence teaches: performance, data quality, drift and calibration." status={<><span className="badge b-neutral" title="Findings for human review; they change nothing">Advisory</span><ProvenanceBadge kind="PAPER" /><span className="badge b-na">LIVE ANALYTICS UNAVAILABLE</span></>}><p>Understand performance, research quality, outcomes and analytical reliability across your paper record. Advisory only: nothing here changes a setting, a strategy or a trade.</p></PageHead>
      <RefToolbar label="Analytics" tabs={<FilterLinks label="Analytics sections" items={SECTIONS.map((s) => ({ href: s.id === "overview" ? path : `${path}?section=${s.id}`, label: s.label, current: s.id === current.id, icon: ABOUT[s.id]?.[0] }))} />} />
      <div className="grid">
        <Note tone="pending">PAPER only. Every figure here comes from simulated paper trading, much of it on synthetic fixture data. None of it is live-market performance, and nothing on this page changes any setting.</Note>
        <RSection n={n} icon={icon} title={current.label} className="page-block insight-block" testId="insights-section">
          <Note tone="neutral" icon="info">{about}</Note>
          <div className="min-w-0"><SectionMount><Body /></SectionMount></div>
        </RSection>
      </div>
    </>
  );
}
