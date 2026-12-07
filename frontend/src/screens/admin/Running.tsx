"use client";
/**
 * ADMIN · System health, background jobs (/admin/observability): every job the back end runs, grouped by what it is for, each with what it does, how often, when it last ran, when it runs next,
 * and a verdict worked out from the evidence (systemCatalogue.ts). "Not reported" is never shown as working. Also the signal-flow strip the Dashboard shows.
 * Laid out as a report (T2 rebuild): the verdict, a summary band of counts by state, a filter bar, then one report table per group. Read-only: nothing here changes a job or a switch.
 */
import Link from "next/link";
import { useMemo, useState } from "react";
import { ChevronRight } from "lucide-react";
import { useAdminDataSources, useAdminSystem } from "@/api/adminHooks";
import { useOpsOverview, useOpsScheduler, useOpsWorkers } from "@/api/opsHooks";
import { useReviewQueue } from "@/api/adminReviewHooks";
import { useTgPipeline } from "@/api/telegramIntelHooks";
import { useAdminDistributions } from "@/api/hooks";
import { formatIst } from "@/lib/format";
import { Badge, Chips, Freshness, Loading, Notice } from "@/design/ui";
import { Fig, FilterBar, Report, Rows, StatusLine, Summary } from "./console";
import { useHeaderArt } from "@/design/pageArt";
import { GROUPS, RUN_LABEL, RUN_ORDER, RUN_TONE, ageSec, agoText, catalogue, tally, type Item, type Run } from "./systemCatalogue";

/** The evidence for the catalogue, and the catalogue itself (re-worked whenever any read changes). */
export function useCatalogue() {
  const workers = useOpsWorkers(), scheduler = useOpsScheduler(), overview = useOpsOverview(), system = useAdminSystem(), sources = useAdminDataSources();
  const qs = [workers, scheduler, overview, system, sources];
  const loading = qs.some((q) => q.isLoading), failed = qs.filter((q) => q.error).length;
  const items = useMemo(() => catalogue({ workers: workers.data, scheduler: scheduler.data, overview: overview.data, system: system.data, sources: sources.data }, Date.now()),
    [workers.data, scheduler.data, overview.data, system.data, sources.data]);
  return { items, loading, failed, asOf: overview.data?.asOf ?? workers.data?.asOf ?? null };
}

const RUNS: Run[] = ["failing", "attention", "unknown", "off", "working"];
/** "3 working · 1 needs a look …" as small status chips; each a link to the filtered list. */
export function RunTally({ items, link = true }: { items: Item[]; link?: boolean }) {
  const t = tally(items);
  return <div className="cs-tally" role="list" aria-label="Background jobs by state">{RUNS.filter((r) => t[r] > 0).map((r) => {
    const body = <><span className="dot" data-tone={RUN_TONE[r]} aria-hidden /><b>{t[r]}</b> {RUN_LABEL[r].toLowerCase()}</>;
    return <span role="listitem" key={r}>{link ? <Link className="cs-chip" data-run={r} href={`/admin/observability?show=${r === "working" ? "working" : r === "off" ? "off" : "problems"}`}>{body}</Link> : <span className="cs-chip" data-run={r}>{body}</span>}</span>;
  })}</div>;
}

type Filter = "all" | "problems" | "off" | "working";
/** The background-jobs report: the verdict, the counts by state, a filter, then one report table per group of jobs. */
export function RunningPage({ initial }: { initial: string | null }) {
  const { items, loading, failed, asOf } = useCatalogue(), [f, setF] = useState<Filter>(initial === "problems" || initial === "off" || initial === "working" ? initial : "all");
  const t = tally(items), problems = t.failing + t.attention + t.unknown;
  useHeaderArt({ tone: loading ? undefined : t.failing > 0 ? "bad" : problems > 0 ? undefined : "ok" }); // green and flowing only when nothing is failing, late or unreported
  const shown = (i: Item) => f === "all" || (f === "problems" ? i.run === "failing" || i.run === "attention" || i.run === "unknown" : i.run === f);
  const n = (k: Run): string | null => (loading ? null : String(t[k]));
  const groups = GROUPS.map((g) => ({ g, rows: items.filter((i) => i.group === g.id && shown(i)).sort((a, b) => RUN_ORDER[a.run] - RUN_ORDER[b.run]) })).filter((x) => x.rows.length > 0);
  return (
    <>
      <StatusLine tone={loading ? undefined : t.failing > 0 ? "bad" : t.attention > 0 ? "warn" : "ok"} aside={asOf ? <Freshness at={asOf} staleAfterSec={120} badAfterSec={900} /> : undefined}>
        <p>{loading ? "Reading the back end…" : t.failing > 0 ? <>{t.failing} job{t.failing === 1 ? " is" : "s are"} <span className="down">not working</span></> : t.attention > 0 ? <>{t.attention} job{t.attention === 1 ? " needs" : "s need"} a look</> : <>Everything that is switched on <span className="up">is working</span></>}</p>
        <p className="cs-status-sub">{items.length} background jobs and switches. Each says what it does, how often it runs and the evidence behind its state.</p>
      </StatusLine>
      <Summary label="Background jobs by state">
        <Fig label="Not working" value={n("failing")} missing="Loading…" sub="last run failed or its process is down" tone={t.failing ? "bad" : "ok"} testId="sum-failing" />
        <Fig label="Needs a look" value={n("attention")} missing="Loading…" sub="late, retried or degraded" tone={t.attention ? "warn" : "ok"} />
        <Fig label="Not reported" value={n("unknown")} missing="Loading…" sub="no evidence, so nothing is claimed" tone={t.unknown ? "warn" : "off"} />
        <Fig label="Switched off" value={n("off")} missing="Loading…" sub="by a setting or by design" tone="off" />
        <Fig label="Working" value={n("working")} missing="Loading…" sub="recent evidence of a good run" tone="ok" />
      </Summary>
      {failed > 0 && <Notice tone="warn" title={`${failed} status read${failed === 1 ? "" : "s"} failed.`}>Jobs that depend on it show &quot;Not reported&quot;, never &quot;Working&quot;.</Notice>}
      <FilterBar label="Filter the jobs" meta={loading ? undefined : <Rows n={groups.reduce((k, x) => k + x.rows.length, 0)} of={`of ${items.length}`} />}>
        <Chips label="Show" value={f} onChange={setF} items={[{ id: "all", label: "All", count: items.length }, { id: "problems", label: "Needs a look", count: problems }, { id: "off", label: "Switched off", count: t.off }, { id: "working", label: "Working", count: t.working }]} />
      </FilterBar>
      {loading ? <Loading label="Loading the system status" /> : groups.map(({ g, rows }) => (
        <Report key={g.id} id={`g-${g.id}`} title={g.title} note={g.what} aside={<RunTally items={items.filter((i) => i.group === g.id)} link={false} />}>
          <div className="table-wrap" role="region" tabIndex={0} aria-label={`${g.title}: background jobs`}>
            <table className="cs-tbl">
              <caption className="sr-only">{g.title}: each job, its state, how often it runs and when it last and next runs</caption>
              <thead><tr><th scope="col">Job</th><th scope="col">State</th><th scope="col">Runs</th><th scope="col">Last</th><th scope="col">Next</th><th scope="col"><span className="sr-only">Open</span></th></tr></thead>
              <tbody>{rows.map((i) => <SysRow key={i.id} i={i} />)}</tbody>
            </table>
          </div>
        </Report>
      ))}
    </>
  );
}

function SysRow({ i }: { i: Item }) {
  const now = Date.now();
  return (
    <tr data-run={i.run} data-testid={`sys-${i.id}`}>
      <td data-label="Job">
        <div className="cs-job-name">{i.name}</div>
        <p className="cs-job-what">{i.what}</p>
        <p className="cs-job-detail">{i.detail}</p>
        {i.tech.length > 0 && <details className="cs-tech"><summary>Technical details</summary><dl>{i.tech.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl></details>}
      </td>
      <td data-label="State" className="nowrap"><Badge tone={RUN_TONE[i.run]}>{i.label}</Badge></td>
      <td data-label="Runs">{i.cadence ?? <span className="faint">—</span>}</td>
      <td data-label="Last" className="nowrap">{i.last ? <span title={formatIst(i.last)}>{agoText(ageSec(i.last, now))}</span> : <span className="faint">—</span>}</td>
      <td data-label="Next" className="nowrap">{i.next ? formatIst(i.next) : <span className="faint">—</span>}</td>
      <td className="nowrap">{i.href ? <Link href={i.href} aria-label={`Open ${i.name}`} className="row">Open<ChevronRight aria-hidden size={14} /></Link> : null}</td>
    </tr>
  );
}

// ── the signal flow ────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
interface Node { id: string; title: string; figure: string | null; sub: string; href: string; run: Run | null }
/** How one Telegram call becomes a closed paper trade, each step with its live figure and the state of the job behind it. */
export function SignalFlow({ items }: { items: Item[] }) {
  const sources = useAdminDataSources(), pipe = useTgPipeline(), rq = useReviewQueue(), dist = useAdminDistributions({ limit: 200, outcome: "DISTRIBUTED" });
  const run = (id: string): Run | null => items.find((i) => i.id === id)?.run ?? null;
  const worst = (...ids: string[]): Run | null => { const rs = ids.map(run).filter((r): r is Run => r !== null).sort((a, b) => RUN_ORDER[a] - RUN_ORDER[b]); return rs[0] ?? null; };
  const tg = sources.data?.telegram, ready = pipe.data ? (pipe.data.candidates["READY_FOR_DECISION"] ?? 0) + (pipe.data.candidates["NEW"] ?? 0) : null;
  const nodes: Node[] = [
    { id: "capture", title: "Telegram", figure: tg && tg.available ? String(tg.messagesLast24h) : null, sub: "messages in 24 h", href: "/admin/operations?s=capture", run: worst("capture") },
    { id: "read", title: "Read", figure: pipe.data ? String(pipe.data.claimsParsed) : null, sub: pipe.data ? `of ${pipe.data.claimsTotal} calls understood` : "calls understood", href: "/channels", run: worst("outbox", "tg-candidates", "tg-follow") },
    { id: "research", title: "Research", figure: ready === null ? null : String(ready), sub: "candidates in research", href: "/opportunities?s=candidates", run: worst("pipeline", "q-signal", "s-expiry") },
    { id: "review", title: "Score 75+", figure: rq.data ? String(rq.data.pending.length) : null, sub: "held below 75 (optional)", href: "/opportunities#review", run: null },
    { id: "send", title: "To traders", figure: dist.data ? String(dist.data.distributions.length) : null, sub: "recent signals sent", href: "/opportunities", run: worst("pipeline") },
    { id: "paper", title: "Paper trades", figure: null, sub: "watched, closed at stop or target", href: "/admin/observability?show=all#g-paper", run: worst("management", "s-breakers", "sw-paper") },
  ];
  return (
    <ol className="cs-flow" aria-label="How a signal flows through TWINS">
      {nodes.map((n, k) => (
        <li key={n.id}>
          <Link className="cs-flow-node" href={n.href} data-run={n.run ?? undefined} data-testid={`flow-${n.id}`}>
            <span className="cs-flow-step">Step {k + 1}</span>
            <span className="cs-flow-title">{n.title}{n.run && <span className="dot" data-tone={RUN_TONE[n.run]} title={RUN_LABEL[n.run]} aria-hidden />}</span>
            <span className="cs-flow-fig">{n.figure ?? "—"}</span>
            <span className="cs-flow-sub">{n.sub}</span>
            {n.run && n.run !== "working" && <span className="sr-only">Behind this step: {RUN_LABEL[n.run]}</span>}
          </Link>
        </li>
      ))}
    </ol>
  );
}
