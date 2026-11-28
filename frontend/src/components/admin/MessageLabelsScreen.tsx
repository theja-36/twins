"use client";
import { useState } from "react";
import { useCreateSample, useLabelEvaluation, useLabelNext, useMessageLabels, useRecordLabel } from "@/api/messageLabelHooks";
import { HUMAN_LABEL_CHOICES, TG10_PILOT, type LabelEvaluationT, type MessageLabelsT } from "@/api/messageLabelTypes";
import { formatIst } from "@/lib/format";
import { deriveState } from "@/state/dataState";
import { Button, Field, PageHead } from "@/ui/primitives";
import { DataRegion } from "@/ui/state";
import { DataTable } from "@/ui/table";
import { Card, WorkArea } from "@/ui/trading";

export const LABEL_TEXT: Record<(typeof HUMAN_LABEL_CHOICES)[number], string> = {
  NEW_SIGNAL: "A new call", REVISION: "Changes a call (entry, stop, or an edit)", CANCEL: "Cancels a call", EXIT_UPDATE: "Exits or books part of a call", TARGET_UPDATE: "Changes the targets",
  PERFORMANCE_CLAIM: "Claims a result", COMMENTARY: "Commentary, no call", UNSURE: "I cannot tell",
};
type Sample = MessageLabelsT["samples"][number];
type Eval = LabelEvaluationT["evaluation"];
const pct = (v: number | null): string => (v === null ? "—" : `${(v * 100).toFixed(1)}%`);
const ci = (c: [number, number] | null): string => (c ? `95% interval ${(c[0] * 100).toFixed(1)}–${(c[1] * 100).toFixed(1)}%` : "no interval yet");
const today = (): string => new Date().toISOString().slice(0, 10).replace(/-/g, "");

/**
 * Phase 9 step 32 (TG-10): a person's BLIND labels of a reproducible sample of live Telegram messages, and how often the typing rules agree with them. The rules' answer is never shown
 * while labelling; the evaluation shows only totals. Nothing here changes a rule, a message or a decision.
 */
export function MessageLabelsScreen() {
  const list = useMessageLabels(), d = list.data, [sel, setSel] = useState<string | null>(null), [tab, setTab] = useState<"label" | "agreement" | "evaluate">("label");
  const create = useCreateSample(), [size, setSize] = useState("200"), [days, setDays] = useState("30"), [seed, setSeed] = useState(`tg10-${today()}`);
  const submit = (e: React.FormEvent) => { e.preventDefault(); create.mutate({ size: Number(size), days: Number(days), seed }, { onSuccess: (r) => { setSel(r.sample.id); setTab("label"); } }); };
  const pilotDrawn = (d?.samples ?? []).find((x) => x.kind === "PILOT" && x.seed === TG10_PILOT.seed);
  const preparePilot = () => create.mutate({ ...TG10_PILOT }, { onSuccess: (r) => { setSel(r.sample.id); setTab("label"); } });
  return (
    <>
      <PageHead eyebrow="Monitoring" title="Message labels" art="performance-improvement" subtitle="Measure how often the Telegram message-typing rules agree with a person, on a sample nobody chose by hand." />
      <WorkArea railLabel="How this works" rail={<>
        <Card title="How this works" testId="labels-about">
          <ul className="checklist small">{(d?.notes ?? []).map((n) => <li key={n}>{n}</li>)}</ul>
          <p className="small muted m-0">Rules {d?.rulesVersion ?? "telegram-message-type-v1"}. A figure is read as evidence from {d?.minLabelled ?? 100} labelled messages.</p>
        </Card>
        <Card title="The owner decides" testId="labels-decision">
          <ul className="plain small"><li><b>Sample size</b> and <b>window</b>: how many messages, from how many days.</li><li><b>Who labels</b>: one administrator, or two for an agreement check.</li></ul>
        </Card>
      </>} main={
        <DataRegion state={deriveState({ loading: list.isLoading, error: list.error, hasData: !!d, empty: false })} what="the label samples" onRetry={() => void list.refetch()}>
          <Card title="TG-10 pilot (preliminary)" testId="labels-pilot">
            <p className="small m-0 mb-2"><span className="badge b-warn">PILOT · PRELIMINARY</span> Every stored message with text in the {TG10_PILOT.days} days before {formatIst(TG10_PILOT.asOf)}: exactly {TG10_PILOT.expect}, or nothing is drawn. You label all of them; a second administrator labels only the first {TG10_PILOT.agreementSet}, for the agreement check. Its figures are never read as accuracy evidence.</p>
            {pilotDrawn ? <p className="small m-0" data-testid="labels-pilot-drawn">The pilot is drawn ({formatIst(pilotDrawn.createdAt)}). Open it in the list below.</p> : <Button variant="primary" onClick={preparePilot} disabled={create.isPending}>Prepare the TG-10 pilot</Button>}
          </Card>
          <Card title="Draw a sample" testId="labels-draw">
            <form className="row g14 m-0" onSubmit={submit} aria-label="Draw a sample">
              <Field id="ls-size" label="Messages" type="number" min={10} max={2000} value={size} onChange={(e) => setSize(e.target.value)} />
              <Field id="ls-days" label="From the last (days)" type="number" min={1} max={90} value={days} onChange={(e) => setDays(e.target.value)} />
              <Field id="ls-seed" label="Seed" value={seed} onChange={(e) => setSeed(e.target.value)} hint="the same seed over the same messages draws the same sample" />
              <div className="field"><span className="sr">Draw</span><Button type="submit" variant="primary" disabled={create.isPending}>Draw sample</Button></div>
            </form>
            {create.error && <p className="small m-0 mt-2" role="alert" data-testid="labels-draw-error">{create.error.reasons.includes("no_messages") ? "No stored message with text in that window: nothing to sample." : create.error.reasons.includes("population_changed") ? `Not drawn: the window no longer holds exactly the pilot's messages (${create.error.reasons.filter((r) => /^(expected|found):/.test(r)).join(", ")}).` : `Not drawn: ${create.error.message}`}</p>}
          </Card>
          <DataTable<Sample> caption="Label samples" rows={d?.samples ?? []} rowKey={(s) => s.id} columns={[
            { key: "c", header: "Drawn", render: (s) => formatIst(s.createdAt) }, { key: "s", header: "Seed", render: (s) => <><code>{s.seed}</code>{s.kind === "PILOT" ? <> <span className="badge b-warn" data-testid="labels-pilot-badge">PILOT · PRELIMINARY</span></> : null}</> },
            { key: "n", header: "Messages", align: "right", render: (s) => <span className="num">{s.size}</span> }, { key: "w", header: "Window", hideOnMobile: true, render: (s) => `${formatIst(s.windowFrom)} – ${formatIst(s.windowTo)}` },
            { key: "m", header: "Labelled by you", align: "right", render: (s) => <span className="num">{s.labelledByMe ?? 0} of {s.size}</span> }, { key: "l", header: "Labellers", align: "right", hideOnMobile: true, render: (s) => <span className="num">{s.labellers ?? 0}</span> },
            { key: "a", header: "Open", render: (s) => <span className="row g8"><Button onClick={() => { setSel(s.id); setTab("label"); }} aria-label={`Label sample ${s.seed}`}>Label</Button>{s.agreementSet > 0 && <Button onClick={() => { setSel(s.id); setTab("agreement"); }} aria-label={`Label the agreement set of sample ${s.seed}`}>Second labeller: first {s.agreementSet}</Button>}<Button onClick={() => { setSel(s.id); setTab("evaluate"); }} aria-label={`Evaluate sample ${s.seed}`}>Evaluate</Button></span> },
          ]} />
          {sel && (tab === "evaluate" ? <EvaluationPanel sampleId={sel} /> : <LabelPanel key={`${sel}:${tab}`} sampleId={sel} agreementOnly={tab === "agreement"} />)}
        </DataRegion>
      } />
    </>
  );
}

function LabelPanel({ sampleId, agreementOnly }: { sampleId: string; agreementOnly: boolean }) {
  const q = useLabelNext(sampleId, agreementOnly), rec = useRecordLabel(sampleId), [note, setNote] = useState(""), n = q.data?.next ?? null, s = q.data?.sample;
  return (
    <Card title={agreementOnly ? "Second labeller: the agreement set" : "Label the next message"} testId="labels-next">
      <DataRegion state={deriveState({ loading: q.isLoading, error: q.error, hasData: !!q.data, empty: false })} what="the next message" onRetry={() => void q.refetch()}>
        {s && <p className="small muted m-0 mb-2" data-testid="labels-progress">You have labelled {s.labelledByMe} of {s.size}.{s.kind === "PILOT" ? " This is the PILOT: preliminary, never accuracy evidence." : ""}{agreementOnly ? ` Only the first ${s.agreementSet} are shown: label them without looking at anyone else's labels.` : ""}</p>}
        {n ? (
          <>
            <p className="xs muted m-0" data-testid="labels-meta">Message {n.position} of {s?.size ?? "?"} · {n.channel ?? "unknown channel"} · {formatIst(n.at)}{n.isEdit ? " · an edit of an earlier message" : ""}{n.isReply ? " · a reply to an earlier message" : ""}</p>
            <blockquote className="quote m-0 my-2" data-testid="labels-text">{n.text}</blockquote>
            <div className="row g8 wrap" role="group" aria-label="What is this message?">
              {HUMAN_LABEL_CHOICES.map((l) => <Button key={l} disabled={rec.isPending} onClick={() => rec.mutate({ messageId: n.messageId, label: l, ...(note.trim() ? { note: note.trim().slice(0, 300) } : {}) }, { onSuccess: () => setNote("") })}>{LABEL_TEXT[l]}</Button>)}
            </div>
            <Field id="lb-note" label="Note (optional)" value={note} maxLength={300} onChange={(e) => setNote(e.target.value)} />
            {rec.error && <p className="small m-0" role="alert">Not recorded: {rec.error.message}</p>}
          </>
        ) : <p className="small m-0" data-testid="labels-done">{agreementOnly ? `You have labelled every message of the agreement set (the first ${s?.agreementSet ?? 0}).` : "You have labelled every message of this sample."}</p>}
      </DataRegion>
    </Card>
  );
}

function EvaluationPanel({ sampleId }: { sampleId: string }) {
  const q = useLabelEvaluation(sampleId, true), e: Eval | undefined = q.data?.evaluation;
  return (
    <Card title="The rules against the labels" testId="labels-evaluation">
      <DataRegion state={deriveState({ loading: q.isLoading, error: q.error, hasData: !!q.data, empty: !!e && e.referenced === 0 })} what="the evaluation" emptyHint="No message of this sample has a usable label yet." onRetry={() => void q.refetch()}>
        {e && <>
          {e.preliminary && <p className="small m-0 mb-2" data-testid="labels-preliminary"><span className="badge b-warn">PILOT · PRELIMINARY</span> These figures come from the pilot: they are shown, and are never read as accuracy evidence.</p>}
          <dl className="kv stack">
            <dt>Agreement</dt><dd data-testid="labels-agreement">{e.agreement.correct} of {e.agreement.n} ({pct(e.agreement.rate)}, {ci(e.agreement.ci95)})</dd>
            <dt>When the rules typed it</dt><dd>{e.typedAccuracy.correct} of {e.typedAccuracy.n} ({pct(e.typedAccuracy.rate)}, {ci(e.typedAccuracy.ci95)})</dd>
            <dt>Sent to a person</dt><dd>{e.abstention.unclassified} of {e.abstention.n} the rules could not type ({pct(e.abstention.rate)})</dd>
            <dt>Labels</dt><dd>{e.labelled} of {e.sampleSize} labelled; {e.unsure} unsure and {e.disagreed} where labellers disagreed are left out</dd>
            <dt>Between labellers</dt><dd>{e.interLabeller.both ? `${e.interLabeller.agreed} of ${e.interLabeller.both} the same (kappa ${e.interLabeller.kappa ?? "—"})` : "one labeller so far: no agreement to measure"}</dd>
          </dl>
          {!e.enoughToRead && !e.preliminary && <p className="small muted m-0" data-testid="labels-sample-note">{e.referenced} labelled message(s) is fewer than {e.minLabelled}: these figures are shown, not read as evidence.</p>}
          <DataTable caption="Per type" rows={e.perType.filter((t) => t.support || t.predicted)} rowKey={(t) => t.type} columns={[
            { key: "t", header: "Type", render: (t) => <b>{t.type}</b> }, { key: "s", header: "By the person", align: "right", render: (t) => <span className="num">{t.support}</span> },
            { key: "p", header: "By the rules", align: "right", render: (t) => <span className="num">{t.predicted}</span> }, { key: "pr", header: "Precision", align: "right", render: (t) => pct(t.precision) }, { key: "r", header: "Recall", align: "right", render: (t) => pct(t.recall) },
          ]} />
        </>}
      </DataRegion>
    </Card>
  );
}
