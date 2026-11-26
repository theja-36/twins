"use client";
import { useState } from "react";
import { INSIGHT_KINDS, INSIGHT_RECOMMENDATION_REVIEW } from "@twins/api-contracts";
import { useInsights } from "@/api/analyticsHooks";
import type { InsightRowData } from "@/api/analyticsTypes";
import { formatIst } from "@/lib/format";
import { Banner } from "@/ui/primitives";
import { GenericRows, Section, SectionFrame, upperWords } from "./shared";
import { Explain } from "@/ui/primitives";

const fixtureBacked = (p: unknown): boolean => typeof p === "object" && p !== null && (p as { fixtureBacked?: unknown }).fixtureBacked === true;

/** One insight, as plain text. The recommendation is REVIEW or none: there is no action to take, so no button exists. */
function InsightCard({ i }: { i: InsightRowData }) {
  const review = i.recommendation === INSIGHT_RECOMMENDATION_REVIEW;
  return (
    <article className="panel flat min-w-0" aria-label={`${upperWords(i.kind)} insight: ${i.subject}`}>
      <p className="cluster m-0 mb-1.5">
        <span className="badge b-neutral" title={`${upperWords(i.kind)} insight · reliability ${upperWords(i.reliability)}`}>{i.severity}</span>
        {fixtureBacked(i.provenance) && <span className="badge b-fix">FIXTURE-BACKED DATA</span>}
        {review && <span className="badge b-dec" title="A human should look at this. Nothing is changed automatically.">FOR HUMAN REVIEW</span>}
      </p>
      <h3 className="m-0 mb-1">{i.subject}</h3>
      <p className="m-0 mb-2">{i.statement}</p>
      <p className="xs muted m-0">Based on <span className="num">{i.outcomeCount}</span> outcomes</p>
      <details className="mt-1.5"><summary className="small">Details{i.limitations.length > 0 ? ` · ${i.limitations.length} limitation${i.limitations.length === 1 ? "" : "s"}` : ""}</summary>
        <p className="cluster m-0 mt-1.5"><span className="badge b-neutral">{upperWords(i.kind)}</span><span className="badge b-neutral">RELIABILITY {upperWords(i.reliability)}</span>{!review && <span className="badge b-na">NO RECOMMENDATION</span>}</p>
        <p className="xs muted m-0 mt-1.5">Scope {upperWords(i.scope)} · based on {i.outcomeCount} outcomes{i.periodStart ? ` · ${formatIst(i.periodStart)} to ${formatIst(i.periodEnd)}` : ""} · generated {formatIst(i.createdAt)}</p>
        <p className="xs muted m-0 mt-0.5">Method: {i.method} · {i.algorithmVersion}</p>
        {i.limitations.length > 0 && <><h4 className="small m-0 mt-2">Limitations</h4><ul className="bullets mt-1">{i.limitations.map((l) => <li key={l}>{l}</li>)}</ul></>}
        <h4 className="small m-0 mt-2">Recorded provenance, evidence and metrics</h4><GenericRows rows={[i.provenance, i.evidenceRefs, i.metrics]} caption="Insight details" />
      </details>
    </article>
  );
}

export function InsightsSection() {
  const [kind, setKind] = useState(""), q = useInsights({ ...(kind ? { kind } : {}), limit: 100 }), env = q.data, rows = env?.data ?? [];
  return (
    <>
      <Banner tone="info" label="Review only">An insight can ask a person to look at something. It changes no strategy, weight, threshold, risk limit, size, capital, stop, approval, order, trading mode, kill switch or permission, and this page has no control that could.</Banner>
      <div className="field mw-320 m-0 my-3"><label htmlFor="ik">Insight kind</label><select id="ik" className="input" value={kind} onChange={(e) => setKind(e.target.value)}><option value="">All kinds</option>{INSIGHT_KINDS.map((k) => <option key={k} value={k}>{upperWords(k)}</option>)}</select></div>
      <SectionFrame what="insights" q={q} env={env} emptyHint={kind ? "No insight of this kind exists. Choose another kind." : "No insight has been generated yet. Insights are written by the learning cycle after outcomes exist; a read of this page never creates them."}>
        <Section id="is-h" title="Generated insights">
          <Explain className="small muted">{rows.length} insights (up to 100 shown, in the order returned). Statements are plain text from the backend; they are not instructions.</Explain>
          {rows.length === 0 ? <p className="muted" role="status">No insight of this kind.</p> : <div className="grid gap-3">{rows.map((i) => <InsightCard key={i.id} i={i} />)}</div>}
        </Section>
      </SectionFrame>
    </>
  );
}
