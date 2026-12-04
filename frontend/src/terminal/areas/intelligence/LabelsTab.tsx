"use client";
/**
 * Intelligence · Message labels (replaces classic src/components/admin/MessageLabelsScreen.tsx, TG-10). A person's BLIND labels of a reproducible sample of live Telegram messages, and how
 * often the typing rules agree with them. The rules' answer is never shown while labelling; the evaluation shows only totals. Nothing here changes a rule, a message or a decision.
 * Same hooks and request bodies as the classic screen.
 * FE-11: the dated TG-10 pilot is a ONE-OFF. Its panel is shown only until the pilot sample exists; after that it is retired from the screen (the drawn pilot stays in the sample list with
 * its PILOT badge). Its request is unchanged (TG10_PILOT, the classic body): generalising it would need a server-side pilot definition, which does not exist.
 */
import { useState, type FormEvent } from "react";
import { useCreateSample, useLabelEvaluation, useLabelNext, useMessageLabels, useRecordLabel } from "@/api/messageLabelHooks";
import { HUMAN_LABEL_CHOICES, TG10_PILOT, type MessageLabelsT } from "@/api/messageLabelTypes";
import { formatIst } from "@/lib/format";
import { Async, Badge, Button, Callout, ConfirmDialog, DataTable, EmptyState, Freshness, Grid, KeyValue, Panel, TextField } from "@/ds/components";
import { at } from "./shared";

const LABEL_TEXT: Record<(typeof HUMAN_LABEL_CHOICES)[number], string> = {
  NEW_SIGNAL: "A new call", REVISION: "Changes a call (entry, stop, or an edit)", CANCEL: "Cancels a call", EXIT_UPDATE: "Exits or books part of a call", TARGET_UPDATE: "Changes the targets",
  PERFORMANCE_CLAIM: "Claims a result", COMMENTARY: "Commentary, no call", UNSURE: "I cannot tell",
};
type Sample = MessageLabelsT["samples"][number];
const pctT = (v: number | null): string => (v === null ? "—" : `${(v * 100).toFixed(1)}%`);
const ci = (c: [number, number] | null): string => (c ? `95% interval ${(c[0] * 100).toFixed(1)}–${(c[1] * 100).toFixed(1)}%` : "no interval yet");
const today = (): string => new Date().toISOString().slice(0, 10).replace(/-/g, "");
const PILOT = <span data-testid="labels-pilot-badge"><Badge tone="warn">PILOT · PRELIMINARY</Badge></span>;

export function LabelsTab() {
  const list = useMessageLabels(), d = list.data, [sel, setSel] = useState<string | null>(null), [mode, setMode] = useState<"label" | "agreement" | "evaluate">("label");
  const create = useCreateSample(), [size, setSize] = useState("200"), [days, setDays] = useState("30"), [seed, setSeed] = useState(`tg10-${today()}`), [confirm, setConfirm] = useState<"sample" | "pilot" | null>(null);
  const pilotDrawn = (d?.samples ?? []).find((x) => x.kind === "PILOT" && x.seed === TG10_PILOT.seed), chosen = (d?.samples ?? []).find((x) => x.id === sel) ?? null;
  const open = (id: string, m: typeof mode) => { setSel(id); setMode(m); };
  const draw = () => create.mutate({ size: Number(size), days: Number(days), seed }, { onSuccess: (r) => open(r.sample.id, "label"), onSettled: () => setConfirm(null) });
  const pilot = () => create.mutate({ ...TG10_PILOT }, { onSuccess: (r) => open(r.sample.id, "label"), onSettled: () => setConfirm(null) });
  const err = create.error;
  return (
    <>
      <Async q={list}>{(x) => (
        <>
          <Grid main>
            <div className="intelligence-stack">
              {!pilotDrawn && <Panel title="One-off: TG-10 pilot (preliminary)">
                <div data-testid="labels-pilot" className="intelligence-stack">
                  <p className="ds-small"><Badge tone="warn">PILOT · PRELIMINARY</Badge> A one-off, dated sample: every stored message with text in the {TG10_PILOT.days} days before {formatIst(TG10_PILOT.asOf)}: exactly {TG10_PILOT.expect}, or nothing is drawn. You label all of them; a second administrator labels only the first {TG10_PILOT.agreementSet}, for the agreement check. Its figures are never read as accuracy evidence. Once drawn, this panel goes away and the pilot stays in the list below.</p>
                  <div><Button variant="primary" onClick={() => setConfirm("pilot")} disabled={create.isPending}>Prepare the TG-10 pilot</Button></div>
                </div>
              </Panel>}
              <Panel title="Draw a sample">
                <form className="intelligence-fields" onSubmit={(e: FormEvent) => { e.preventDefault(); setConfirm("sample"); }} aria-label="Draw a sample" data-testid="labels-draw">
                  <TextField id="ls-size" label="Messages" type="number" min={10} max={2000} value={size} onChange={(e) => setSize(e.target.value)} />
                  <TextField id="ls-days" label="From the last (days)" type="number" min={1} max={90} value={days} onChange={(e) => setDays(e.target.value)} />
                  <TextField id="ls-seed" label="Seed" value={seed} onChange={(e) => setSeed(e.target.value)} hint="the same seed over the same messages draws the same sample" />
                  <div className="intelligence-end"><Button type="submit" variant="primary" disabled={create.isPending}>Draw sample</Button></div>
                </form>
                {err && <Callout tone="bad"><span role="alert" data-testid="labels-draw-error">{err.reasons.includes("no_messages") ? "No stored message with text in that window: nothing to sample." : err.reasons.includes("population_changed") ? `Not drawn: the window no longer holds exactly the pilot's messages (${err.reasons.filter((r) => /^(expected|found):/.test(r)).join(", ")}).` : `Not drawn: ${err.message}`}</span></Callout>}
              </Panel>
            </div>
            <Panel title="How this works">
              <div data-testid="labels-about" className="intelligence-stack">
                <ul className="intelligence-plain ds-small">{x.notes.map((n) => <li key={n}>{n}</li>)}</ul>
                <p className="ds-muted ds-small">Rules {x.rulesVersion ?? "telegram-message-type-v1"}. A figure is read as evidence from {x.minLabelled ?? 100} labelled messages.</p>
                <p className="ds-small"><strong>The owner decides</strong>: the sample size and window (how many messages, from how many days), and who labels (one administrator, or two for an agreement check).</p>
              </div>
            </Panel>
          </Grid>
          <Panel title="Label samples" meta={<Freshness at={at(list.dataUpdatedAt)} staleAfterSec={600} />} flush>
            <DataTable<Sample> caption="Label samples" rows={x.samples} rowKey={(s) => s.id} selected={sel} empty={<EmptyState title="No sample drawn yet">Draw one above, or prepare the TG-10 pilot.</EmptyState>} columns={[
              { key: "c", header: "Drawn", render: (s) => formatIst(s.createdAt), sort: (s) => s.createdAt },
              { key: "s", header: "Seed", render: (s) => <span className="ds-status"><code className="ds-mono ds-xsmall">{s.seed}</code>{s.kind === "PILOT" ? PILOT : null}</span> },
              { key: "n", header: "Messages", num: true, render: (s) => s.size },
              { key: "w", header: "Window", render: (s) => <span className="ds-small">{formatIst(s.windowFrom)} – {formatIst(s.windowTo)}</span> },
              { key: "m", header: "Labelled by you", num: true, render: (s) => `${s.labelledByMe ?? 0} of ${s.size}` },
              { key: "l", header: "Labellers", num: true, render: (s) => s.labellers ?? 0 },
              { key: "a", header: "Open", render: (s) => <span className="ds-toolbar">
                <Button size="sm" onClick={() => open(s.id, "label")} aria-label={`Label sample ${s.seed}`}>Label</Button>
                {s.agreementSet > 0 && <Button size="sm" onClick={() => open(s.id, "agreement")} aria-label={`Label the agreement set of sample ${s.seed}`}>Second labeller: first {s.agreementSet}</Button>}
                <Button size="sm" onClick={() => open(s.id, "evaluate")} aria-label={`Evaluate sample ${s.seed}`}>Evaluate</Button>
              </span> },
            ]} />
          </Panel>
          {chosen && (mode === "evaluate" ? <EvaluationPanel key={`${chosen.id}:e`} sampleId={chosen.id} onClose={() => setSel(null)} /> : <LabelPanel key={`${chosen.id}:${mode}`} sampleId={chosen.id} agreementOnly={mode === "agreement"} onClose={() => setSel(null)} />)}
        </>
      )}</Async>
      <ConfirmDialog open={confirm === "sample"} title="Draw this sample?" confirmLabel="Draw sample" busy={create.isPending} onConfirm={draw} onClose={() => setConfirm(null)}
        body={<>{size} messages from the last {days} days, seed &quot;{seed}&quot;. The same seed over the same messages draws the same sample. A sample is stored; it changes no rule, message or decision.</>} />
      <ConfirmDialog open={confirm === "pilot"} title="Prepare the TG-10 pilot?" confirmLabel="Prepare the TG-10 pilot" busy={create.isPending} onConfirm={pilot} onClose={() => setConfirm(null)}
        body={<>Every stored message with text in the {TG10_PILOT.days} days before {formatIst(TG10_PILOT.asOf)}: exactly {TG10_PILOT.expect}, or nothing is drawn. Its figures are never read as accuracy evidence.</>} />
    </>
  );
}

function LabelPanel({ sampleId, agreementOnly, onClose }: { sampleId: string; agreementOnly: boolean; onClose: () => void }) {
  const q = useLabelNext(sampleId, agreementOnly), rec = useRecordLabel(sampleId), [note, setNote] = useState("");
  return (
    <Panel title={agreementOnly ? "Second labeller: the agreement set" : "Label the next message"} actions={<Button size="sm" variant="ghost" onClick={onClose}>Close</Button>}>
      <div data-testid="labels-next" className="intelligence-stack">
        <Async q={q}>{({ sample: s, next: n }) => (
          <>
            <p className="ds-muted ds-small" data-testid="labels-progress">You have labelled {s.labelledByMe} of {s.size}.{s.kind === "PILOT" ? " This is the PILOT: preliminary, never accuracy evidence." : ""}{agreementOnly ? ` Only the first ${s.agreementSet} are shown: label them without looking at anyone else's labels.` : ""}</p>
            {n ? (
              <>
                <p className="ds-muted ds-xsmall" data-testid="labels-meta">Message {n.position} of {s.size} · {n.channel ?? "unknown channel"} · {formatIst(n.at)}{n.isEdit ? " · an edit of an earlier message" : ""}{n.isReply ? " · a reply to an earlier message" : ""}</p>
                <blockquote className="intelligence-quote" data-testid="labels-text">{n.text}</blockquote>
                <div className="ds-toolbar" role="group" aria-label="What is this message?">
                  {HUMAN_LABEL_CHOICES.map((l) => <Button key={l} disabled={rec.isPending} onClick={() => rec.mutate({ messageId: n.messageId, label: l, ...(note.trim() ? { note: note.trim().slice(0, 300) } : {}) }, { onSuccess: () => setNote("") })}>{LABEL_TEXT[l]}</Button>)}
                </div>
                <TextField id="lb-note" label="Note (optional)" value={note} maxLength={300} onChange={(e) => setNote(e.target.value)} />
                {rec.error && <Callout tone="bad"><span role="alert">Not recorded: {rec.error.message}</span></Callout>}
              </>
            ) : <p className="ds-small" data-testid="labels-done">{agreementOnly ? `You have labelled every message of the agreement set (the first ${s.agreementSet}).` : "You have labelled every message of this sample."}</p>}
          </>
        )}</Async>
      </div>
    </Panel>
  );
}

function EvaluationPanel({ sampleId, onClose }: { sampleId: string; onClose: () => void }) {
  const q = useLabelEvaluation(sampleId, true);
  return (
    <Panel title="The rules against the labels" actions={<Button size="sm" variant="ghost" onClick={onClose}>Close</Button>}>
      <div data-testid="labels-evaluation" className="intelligence-stack">
        <Async q={q} isEmpty={(x) => x.evaluation.referenced === 0} empty={<EmptyState title="No message of this sample has a usable label yet" />}>{({ evaluation: e }) => (
          <>
            {e.preliminary && <p className="ds-small" data-testid="labels-preliminary"><Badge tone="warn">PILOT · PRELIMINARY</Badge> These figures come from the pilot: they are shown, and are never read as accuracy evidence.</p>}
            <KeyValue rows={[
              ["Agreement", <span key="a" data-testid="labels-agreement">{e.agreement.correct} of {e.agreement.n} ({pctT(e.agreement.rate)}, {ci(e.agreement.ci95)})</span>],
              ["When the rules typed it", `${e.typedAccuracy.correct} of ${e.typedAccuracy.n} (${pctT(e.typedAccuracy.rate)}, ${ci(e.typedAccuracy.ci95)})`],
              ["Sent to a person", `${e.abstention.unclassified} of ${e.abstention.n} the rules could not type (${pctT(e.abstention.rate)})`],
              ["Labels", `${e.labelled} of ${e.sampleSize} labelled; ${e.unsure} unsure and ${e.disagreed} where labellers disagreed are left out`],
              ["Between labellers", e.interLabeller.both ? `${e.interLabeller.agreed} of ${e.interLabeller.both} the same (kappa ${e.interLabeller.kappa ?? "—"})` : "one labeller so far: no agreement to measure"],
            ]} />
            {!e.enoughToRead && !e.preliminary && <p className="ds-muted ds-small" data-testid="labels-sample-note">{e.referenced} labelled message(s) is fewer than {e.minLabelled}: these figures are shown, not read as evidence.</p>}
            <DataTable caption="Per type" rows={e.perType.filter((t) => t.support || t.predicted)} rowKey={(t) => t.type} columns={[
              { key: "t", header: "Type", render: (t) => <span className="ds-strong">{t.type}</span> }, { key: "s", header: "By the person", num: true, render: (t) => t.support },
              { key: "p", header: "By the rules", num: true, render: (t) => t.predicted }, { key: "pr", header: "Precision", num: true, render: (t) => pctT(t.precision) }, { key: "r", header: "Recall", num: true, render: (t) => pctT(t.recall) },
            ]} />
          </>
        )}</Async>
      </div>
    </Panel>
  );
}
