"use client";
/**
 * Learning & Insights (replaces the frame of src/components/insights/InsightsScreen.tsx). One section at a time, chosen by `?section=` exactly as the classic screen does, so opening the tab
 * makes ONE analytics request. Advisory only and PAPER only: nothing here changes a setting, a strategy or a trade.
 * PARTIAL: each section body (tables, metric cards, the outcome result bars) is the classic section component embedded in a Panel (see NOTES.md); every figure still comes from its own hook.
 */
import { useRouter, useSearchParams } from "next/navigation";
import { SECTIONS } from "@/components/insights/InsightsScreen";
import { SectionMount } from "@/components/insights/guard";
import { Badge, Callout, Panel, TabPanel, Tabs } from "@/ds/components";

const ABOUT: Record<string, string> = {
  overview: "Win rate, expectancy and net result of your closed paper trades, by outcome group.", strategies: "The same figures by strategy, version, instrument, timeframe, regime and exit.",
  channels: "How the Telegram channels' claims turned out.", independent: "How the independent scanner's candidates turned out.", agents: "How each research agent's verdicts matched outcomes.",
  decisions: "How the decisions on your account were made and how they ended.", drift: "Whether recent results differ from the longer record.", "data-quality": "Gaps, staleness and fixture data behind the figures.",
  calibration: "Whether stated confidence matched what happened.", outcomes: "Every recorded outcome, as stored.", insights: "Findings proposed for a person to review; they change nothing.",
};
/** Tab ids are prefixed so they never collide with the area's own tab ids (one of the sections is also called "insights"). */
const tid = (id: string) => `sec-${id}`;

export function InsightsTab() {
  const router = useRouter(), params = useSearchParams(), current = SECTIONS.find((s) => s.id === params.get("section")) ?? SECTIONS[0];
  const Body = current.Body;
  const pick = (t: string) => { const id = t.replace(/^sec-/, ""); router.replace(id === "overview" ? "/insights" : `/insights?section=${id}`); };
  return (
    <div className="rs-stack">
      <div className="rs-row"><Badge tone="info">Advisory</Badge><Badge tone="info">Paper</Badge><Badge tone="off">Live analytics unavailable</Badge></div>
      <Callout tone="warn">PAPER only. Every figure here comes from simulated paper trading, and figures marked “Contains test data” come from synthetic fixtures. None of it is live-market performance, and nothing on this page changes any setting.</Callout>
      <Tabs label="Analytics sections" value={tid(current.id)} onChange={pick} tabs={SECTIONS.map((s) => ({ id: tid(s.id), label: s.label }))} />
      <TabPanel id={tid(current.id)}>
        <Panel title={current.label} meta={<Badge tone="warn">Classic view</Badge>}>
          <p className="ds-muted ds-small">{ABOUT[current.id]}</p>
          <div className="rs-classic" data-testid="insights-section"><SectionMount><Body /></SectionMount></div>
        </Panel>
      </TabPanel>
    </div>
  );
}
