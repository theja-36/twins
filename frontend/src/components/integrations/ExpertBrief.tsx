"use client";
/**
 * The instant Integration Expert: plain answers about ONE connection, read from facts TWINS has already recorded. It is deterministic: no model is called, nothing is sent anywhere,
 * nothing costs money and nothing is changed. By default it says only what happened and what to do next; the six full answers (why it failed, which step is incomplete, whether
 * authentication succeeded, whether real data is arriving, what to do next, whether an administrator must act) open on request. `full` shows all six at once.
 */
import type { IntegrationInstanceT, IntegrationManifestT, ReadinessRowT } from "@/api/integrationTypes";
import { expertBrief, type HubEvidence } from "./hubModel";
import { Explain } from "@/ui/primitives";

export function ExpertBrief({ m, inst, evidence, secretStore, readiness, full = false }: { m: IntegrationManifestT; inst: IntegrationInstanceT | null; evidence: HubEvidence; secretStore: boolean; readiness: ReadinessRowT | null; full?: boolean }) {
  const b = expertBrief(inst, m, evidence, { secretStore, readiness }), why = b.answers[0], admin = b.answers[5];
  const all = <dl className="brief">{b.answers.map((a) => <div key={a.q} data-tone={a.tone}><dt>{a.q}</dt><dd>{a.a}</dd></div>)}</dl>;
  return (
    <div className="help" data-testid="expert-brief" data-status={b.status}>
      <p className="small m-0"><b>{inst ? inst.name : m.name}:</b> {b.headline}</p>
      {full ? all : <>
        <dl className="brief" data-testid="brief-short">
          {why && why.tone === "warn" && <div data-tone="warn"><dt>What happened</dt><dd>{why.a}</dd></div>}
          <div data-tone="na"><dt>What to do next</dt><dd>{b.next}</dd></div>
          {b.adminNeeded && admin && <div data-tone="warn"><dt>Needs an administrator</dt><dd>{admin.a}</dd></div>}
        </dl>
        <details className="more" data-testid="brief-all"><summary>Show all answers</summary>{all}</details>
      </>}
      <Explain className="xs muted m-0">From TWINS&rsquo;s own records. No AI model is involved and nothing is changed.</Explain>
    </div>
  );
}
