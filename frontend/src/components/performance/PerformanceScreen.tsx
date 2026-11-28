"use client";
import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { ProvenanceBadge } from "@/ui/badges";
import { Banner, PageHead } from "@/ui/primitives";
import { Card, WorkArea } from "@/ui/trading";
import { SectionMount } from "@/components/insights/guard";
import { OutcomesSection } from "@/components/insights/OutcomesSection";
import { OverviewSection, StrategiesSection } from "@/components/insights/PerformanceSections";
import { DecisionsSection } from "@/components/insights/PipelineSections";

/** The four recorded-result sections of Learning Insights, reused as they are (same components, same strict schemas, same FIXTURE labels): nothing is recalculated or duplicated here. */
export const PERFORMANCE_SECTIONS = [
  { id: "overview", label: "Overview", Body: OverviewSection }, { id: "outcomes", label: "Outcomes", Body: OutcomesSection },
  { id: "strategies", label: "Strategies", Body: StrategiesSection }, { id: "decisions", label: "Decisions", Body: DecisionsSection },
] as const;

/**
 * Outcomes & Performance (read-only, PAPER): the recorded results, one section at a time so opening the page makes ONE analytics request. The analytics routes are per user, not per account (the backend ignores `accountId`), and outcomes carry no decision id,
 * so no result is linked to a decision here.
 */
export function PerformanceScreen() {
  const path = usePathname(), params = useSearchParams(), current = PERFORMANCE_SECTIONS.find((s) => s.id === params.get("section")) ?? PERFORMANCE_SECTIONS[0], Body = current.Body;
  return (
    <>
      <PageHead eyebrow="Trade" title="Outcomes & performance" art="performance-improvement" subtitle="What your paper trades achieved: outcomes, strategies and decisions." status={<><ProvenanceBadge kind="PAPER" /><span className="badge b-na">LIVE PERFORMANCE UNAVAILABLE</span></>}><p>Recorded results of your PAPER trading. Read-only: nothing here changes a setting, a strategy or a trade.</p></PageHead>
      <WorkArea railLabel="About these results" rail={<>
        <Card title="About these results" testId="perf-about">
          <ul className="checklist small">
            {[["Paper only", "simulated trading, much of it on synthetic fixture data, labelled where it is"], ["Not live performance", "no real-money or live-market result is shown"], ["Per user", "results are for your whole user, not for one account"], ["Not linked to decisions", "outcomes carry no decision id"]].map(([t, why]) => <li key={t}><span className="ck" aria-hidden="true">{"\u2713"}</span><span><b>{t}</b><span className="muted">{why}</span></span></li>)}
          </ul>
          <Banner label="PAPER only">Every figure comes from simulated paper trading. None of it is real-money or live-market performance, and an outcome is not linked to a decision here.</Banner>
        </Card>
        <Card title="Go further">
          <ul className="alist small">
            <li><span><Link className="a-t" href="/insights">Learning Insights</Link><span className="a-s block">channels, agents, drift, data quality, calibration</span></span></li>
            <li><span><Link className="a-t" href="/paper">Paper Trading</Link><span className="a-s block">positions and orders</span></span></li>
            <li><span><Link className="a-t" href="/what-if">What if: decisions not taken</Link><span className="a-s block">hypothetical, on a page of its own: never part of these results</span></span></li>
          </ul>
        </Card>
      </>} main={<>
        <nav aria-label="Performance sections" className="ttabs linktabs">
          {PERFORMANCE_SECTIONS.map((s) => <Link key={s.id} href={s.id === "overview" ? path : `${path}?section=${s.id}`} aria-current={s.id === current.id ? "page" : undefined} scroll={false}>{s.label}</Link>)}
        </nav>
        <SectionMount><Body /></SectionMount>
      </>} />
    </>
  );
}
