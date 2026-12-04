"use client";
/**
 * Intelligence · Historical signals (replaces classic src/components/quant/KnowledgeScreen.tsx). A learned model built from replayed channel histories: what the research agents cite now,
 * the models, one model's review (coverage, chronological split, channel x strategy x regime performance, fingerprints, setups, data gaps), building a model and publishing or withdrawing one
 * with a reason. Publishing never creates a strategy, changes a risk rule, sizes, approves or orders. Same hooks and request bodies as the classic screen.
 */
import { useState } from "react";
import { useBuildKnowledge, useKnowledge, useKnowledgeDecision, useKnowledgeModel, useSignalSets } from "@/api/quantIntelHooks";
import type { KnowledgeModelT, KnowledgeStatsT } from "@/api/quantIntelTypes";
import { formatIst } from "@/lib/format";
import { label } from "@/components/desk/parts";
import { Async, Badge, Button, Callout, ConfirmDialog, DataTable, EmptyState, Freshness, Grid, KeyValue, Metric, Metrics, Panel, Tabs, TextField } from "@/ds/components";
import { Code, Done, Hash, Provenance, WriteError, at, fixed, pct } from "./shared";

const period = (a: string | null, b: string | null): string => (a && b ? `${formatIst(a)} to ${formatIst(b)}` : "no dated signal");
const win = (s: KnowledgeStatsT): string => (s.entered === 0 ? "no trade" : `${pct(s.winRate)} (${s.wins} of ${s.entered})`);
const meanR = (s: KnowledgeStatsT): string => (s.entered === 0 ? "no trade" : `${fixed(s.meanR)} R (lower bound ${fixed(s.meanRLower)})`);
const keyText = (k: string): string => k.split("|").slice(1).map((p) => p.replace("=", " ")).join(" · ");

export function KnowledgeTab() {
  const k = useKnowledge(), [sel, setSel] = useState<string | null>(null), models = k.data?.models ?? [], chosen = models.find((m) => m.id === sel) ?? null, live = models.find((m) => m.published);
  const since = live ? (k.data?.publications ?? []).filter((p) => p.modelId === live.id && p.action === "PUBLISHED").sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0] : undefined;
  return (
    <>
      <Callout tone="warn">Research only. Results describe how signals would have fared on past data with realistic fills and charges. Channel performance is kept apart from independently verified strategy performance. Nothing here sizes, approves or places a trade.</Callout>
      <Panel title="What the research agents cite now" meta={<Freshness at={at(k.dataUpdatedAt)} staleAfterSec={600} />}>
        <Async q={k}>{() => live ? (
          <div className="intelligence-stack">
            <p className="ds-status"><Badge tone="ok">Published</Badge><Provenance value={live.provenance} /></p>
            <p data-testid="kn-live">Research agents cite <strong>{live.name}</strong>.</p>
            <Metrics label="Published model">
              <Metric label="Signals scored" source="Published model summary (server)" value={String(live.summary.coverage.samples)} />
              <Metric label="Setups with enough evidence" source="Published model summary (server)" value={`${live.summary.patterns.sufficient} of ${live.summary.patterns.total}`} />
              <Metric label="Channels" source="Published model summary (server)" value={String(live.summary.coverage.channels)} />
            </Metrics>
            {since && <p className="ds-small">Published {formatIst(since.createdAt)}: <span className="ds-muted">{since.reason}</span></p>}
            <div><Button onClick={() => setSel(live.id)} aria-label={`Review ${live.name}`}>Review this model</Button></div>
          </div>
        ) : <p className="ds-muted" data-testid="kn-live">No model is published: the research agents report historical evidence as unavailable.</p>}</Async>
      </Panel>
      <Grid main>
        <Panel title="Models" flush>
          <Async q={k} isEmpty={(d) => d.models.length === 0} empty={<EmptyState title="No model yet">Build one from your replayed histories: nothing is learned until then.</EmptyState>}>{(d) => (
            <DataTable caption="Models" rows={d.models} rowKey={(m) => m.id} onOpen={(m) => setSel(sel === m.id ? null : m.id)} selected={sel} columns={[
              { key: "n", header: "Model", render: (m) => <span className="ds-status"><span className="ds-strong">{m.name}</span>{m.published && <span data-code="PUBLISHED"><Badge tone="ok">Published</Badge></span>}</span>, sort: (m) => m.name },
              { key: "p", header: "Content", render: (m) => <Provenance value={m.provenance} /> },
              { key: "s", header: "Signals scored", num: true, render: (m) => m.summary.coverage.samples, sort: (m) => m.summary.coverage.samples },
              { key: "e", header: "Setups with enough evidence", render: (m) => `${m.summary.patterns.sufficient} of ${m.summary.patterns.total}` },
              { key: "c", header: "Built", render: (m) => <span className="ds-small">{formatIst(m.createdAt)}</span>, sort: (m) => m.createdAt },
            ]} />
          )}</Async>
        </Panel>
        <Panel title="Build a model"><BuildForm /></Panel>
      </Grid>
      {chosen && <ModelDetail key={chosen.id} m={chosen} onClose={() => setSel(null)} />}
      {(k.data?.publications.length ?? 0) > 0 && (
        <Panel title="Publication history" flush>
          <DataTable caption="Publication history" rows={k.data?.publications ?? []} rowKey={(p) => p.id} columns={[
            { key: "a", header: "Decision", render: (p) => <Code value={p.action} /> },
            { key: "m", header: "Model", render: (p) => models.find((m) => m.id === p.modelId)?.name ?? p.modelId.slice(0, 8) },
            { key: "r", header: "Reason", render: (p) => <span className="ds-small">{p.reason}</span> },
            { key: "t", header: "When", render: (p) => <span className="ds-small">{formatIst(p.createdAt)}</span>, sort: (p) => p.createdAt },
          ]} />
        </Panel>
      )}
    </>
  );
}

function BuildForm() {
  const sets = useSignalSets(), build = useBuildKnowledge(), [name, setName] = useState(""), [chosen, setChosen] = useState<ReadonlySet<string>>(new Set()), [msg, setMsg] = useState<string | null>(null), [confirm, setConfirm] = useState(false);
  const ready = name.trim() !== "" && chosen.size > 0 && chosen.size <= 10 && !build.isPending;
  const toggle = (id: string) => setChosen((cur) => { const n = new Set(cur); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const send = () => { if (!ready) return; setMsg(null); build.mutate({ name: name.trim(), setIds: [...chosen] }, { onSuccess: (r) => setMsg(r.created ? `Built "${r.model.name}" from ${r.model.summary.coverage.samples} scored signals.` : `The same histories and replays already gave "${r.model.name}": nothing new was stored.`), onSettled: () => setConfirm(false) }); };
  return (
    <form className="intelligence-form" aria-label="Build a model" onSubmit={(e) => { e.preventDefault(); if (ready) setConfirm(true); }}>
      <p className="ds-muted ds-xsmall">Each history is read through its latest completed replay: every signal measured against market bars with realistic fills and charges. A channel&apos;s own claims are never used, and a signal the replay could not verify stays unverifiable.</p>
      <Async q={sets} isEmpty={(d) => d.sets.length === 0} empty={<EmptyState title="No signal history yet">Import and replay one in Signal intelligence first.</EmptyState>}>{(d) => (
        <fieldset className="intelligence-fieldset"><legend className="ds-label">Histories to learn from (up to 10)</legend>
          {d.sets.map((s) => <label key={s.id} className="intelligence-check ds-small"><input type="checkbox" checked={chosen.has(s.id)} onChange={() => toggle(s.id)} /> {s.name} <Provenance value={s.provenance} /></label>)}
        </fieldset>
      )}</Async>
      <TextField id="kn-name" label="Name for this model" value={name} maxLength={80} onChange={(e) => setName(e.target.value)} />
      <div><Button type="submit" variant="primary" disabled={!ready}>Build model</Button></div>
      {build.isPending && <p role="status" className="ds-small">Learning from the replayed signals…</p>}
      {msg && <Done testId="kn-built">{msg}</Done>}
      {build.isError && <WriteError e={build.error} />}
      <ConfirmDialog open={confirm} title="Build this model?" confirmLabel="Build model" busy={build.isPending} onConfirm={send} onClose={() => setConfirm(false)}
        body={<>&quot;{name.trim()}&quot; learns from {chosen.size} replayed histor{chosen.size === 1 ? "y" : "ies"}. Building does not publish it: the research agents cite only a published model.</>} />
    </form>
  );
}

function Decision({ m }: { m: KnowledgeModelT }) {
  const published = m.published, kind = published ? "withdraw" : "publish", act = useKnowledgeDecision(kind), [reason, setReason] = useState(""), [confirm, setConfirm] = useState(false);
  if (!published && m.provenance !== "REAL") return <Callout tone="warn"><span data-testid="kn-not-real">This model was built from {label(m.provenance).toLowerCase()} histories. Only a model built entirely from real channel histories can reach the research agents.</span></Callout>;
  const what = published
    ? "The research agents cite this model now. Withdrawing sets every pattern to \"not enough evidence\" for them; the model and its history stay."
    : "Publishing lets the research agents cite this model's training results for independently found opportunities, with its out-of-sample status. It changes no strategy, risk rule or size, and it replaces any model published before.";
  const send = () => act.mutate({ id: m.id, reason: reason.trim() }, { onSuccess: () => setReason(""), onSettled: () => setConfirm(false) });
  return (
    <form className="intelligence-form" aria-label={published ? "Withdraw this model" : "Publish this model"} onSubmit={(e) => { e.preventDefault(); if (reason.trim().length >= 5) setConfirm(true); }}>
      <p className="ds-small">{what}</p>
      <TextField id={`kn-reason-${kind}`} label="Your reason (at least 5 characters)" value={reason} maxLength={400} onChange={(e) => setReason(e.target.value)} />
      <div><Button type="submit" variant={published ? "danger" : "primary"} disabled={reason.trim().length < 5 || act.isPending}>{published ? "Withdraw from research agents" : "Publish to research agents"}</Button></div>
      {act.isSuccess && <Done testId="kn-decided">{act.data.publication.action === "PUBLISHED" ? "Published." : "Withdrawn."}</Done>}
      {act.isError && <WriteError e={act.error} />}
      <ConfirmDialog open={confirm} title={published ? `Withdraw ${m.name}?` : `Publish ${m.name}?`} confirmLabel={published ? "Withdraw from research agents" : "Publish to research agents"} tone={published ? "danger" : "primary"} busy={act.isPending} onConfirm={send} onClose={() => setConfirm(false)}
        body={<>{what} Reason: &quot;{reason.trim()}&quot;.</>} />
    </form>
  );
}

type Part = "learned" | "channels" | "patterns" | "gaps";
function ModelDetail({ m, onClose }: { m: KnowledgeModelT; onClose: () => void }) {
  const q = useKnowledgeModel(m.id), c = m.summary.coverage, sp = m.summary.split, [part, setPart] = useState<Part>("learned");
  return (
    <Panel title={`Model · ${m.name}`} meta={<span className="ds-status">{m.published ? <Badge tone="ok">Published</Badge> : <Badge tone="off">Not published</Badge>}<Provenance value={m.provenance} /><span className="ds-muted ds-small">built {formatIst(m.createdAt)}</span></span>}
      actions={<Button size="sm" variant="ghost" onClick={onClose} aria-label={`Close ${m.name}`}>Close</Button>}>
      <div className="intelligence-stack" data-testid="kn-detail">
        <Metrics label="What the model learned from">
          <Metric label="Signals scored" source="Model summary (server)" value={String(c.samples)} sub={`${c.channels} channel${c.channels === 1 ? "" : "s"}`} />
          <Metric label="Entered" source="Model summary (server)" value={String(c.entered)} sub="filled at a realistic price" />
          <Metric label="No entry" source="Model summary (server)" value={String(c.noEntry)} sub="price never reached" />
          <Metric label="Unverifiable" source="Model summary (server)" value={String(c.unverifiable)} sub="never a win or a loss" />
          <Metric label="Patterns with enough evidence" source="Model summary (server)" value={String(m.summary.patterns.sufficient)} sub={`of ${m.summary.patterns.total}`} />
        </Metrics>
        <Grid cols={2}>
          <Panel title="How it was learned">
            <KeyValue rows={[
              ["Period", period(c.first, c.last)],
              ["Chronological split", <span key="s" className="ds-small">training {sp.counts.TRAIN} · validation {sp.counts.VALIDATION} · out-of-sample {sp.counts.TEST} · {sp.purged} set aside at a boundary (their trade was still open)</span>],
              ["Training ends", sp.trainEnd ? formatIst(sp.trainEnd) : "not enough signals"], ["Validation ends", sp.validationEnd ? formatIst(sp.validationEnd) : "not enough signals"],
              ["Sources", <span key="src" className="ds-small">{m.sources.map((s) => `${s.setName} (${s.channel}): ${s.scored} of ${s.signals} scored, replay ${s.strategyName} v${s.strategyVersion}`).join("; ")}</span>],
              ["Algorithm", <span key="a" className="ds-small">{m.algorithmVersion} · inputs <Hash value={m.datasetSha256} /></span>],
            ]} />
          </Panel>
          <Panel title={m.published ? "Withdraw from the research agents" : "Publish to the research agents"}><Decision m={m} /></Panel>
        </Grid>
        <Async q={q}>{(x) => { const d = x.model.model; return (
          <>
            <Tabs label="Model tables" value={part} onChange={setPart} tabs={[{ id: "learned", label: "Channel, strategy and regime", count: d.table.length }, { id: "channels", label: "Channel fingerprints", count: d.channels.length }, { id: "patterns", label: "Setups learned", count: d.patterns.length }, { id: "gaps", label: "Data gaps" }]} />
            {part === "learned" && <>
              <p className="ds-muted ds-small">Training and out-of-sample results side by side. A thin cell has too few trades to compare and is never ranked.</p>
              <DataTable caption="Channel, strategy and regime" rows={d.table} rowKey={(r) => `${r.channel}|${r.strategy}|${r.regime}`} columns={[
                { key: "c", header: "Channel", render: (r) => r.channel, sort: (r) => r.channel }, { key: "s", header: "Strategy", render: (r) => label(r.strategy) }, { key: "g", header: "Regime", render: (r) => label(r.regime) },
                { key: "t", header: "Training win rate", render: (r) => win(r.train) }, { key: "tr", header: "Training mean", render: (r) => meanR(r.train) },
                { key: "o", header: "Out-of-sample win rate", render: (r) => win(r.outOfSample) }, { key: "or", header: "Out-of-sample mean", render: (r) => meanR(r.outOfSample) },
                { key: "n", header: "Sample", render: (r) => (r.thin ? <span data-code="THIN"><Badge tone="warn">Too few</Badge></span> : <span data-code="OK"><Badge>Enough</Badge></span>) },
              ]} />
            </>}
            {part === "channels" && <>
              <p className="ds-muted ds-small">A hypothesis about each channel&apos;s style from what its messages and the market showed, with the evidence. Event-driven styles are not inferred.</p>
              <DataTable caption="Channel fingerprints" rows={d.channels} rowKey={(r) => r.channel} columns={[
                { key: "c", header: "Channel", render: (r) => r.channel }, { key: "n", header: "Signals", render: (r) => `${r.scored} scored of ${r.signals}` },
                { key: "d", header: "Dominant style", render: (r) => (r.dominant ? <>{label(r.dominant)} <span className="ds-muted ds-xsmall">{pct(r.dominantShare, 0)}</span></> : <span className="ds-muted">none clear</span>) },
                { key: "m", header: "Mix", render: (r) => <span className="ds-small">{Object.entries(r.mix).map(([k, v]) => `${label(k)} ${pct(v, 0)}`).join(" · ")}</span> }, { key: "w", header: "Note", render: (r) => <span className="ds-small">{r.note}</span> },
              ]} />
            </>}
            {part === "patterns" && <>
              <p className="ds-muted ds-small">The same setup keys the research agents use for every candidate. &quot;Enough evidence&quot; needs enough training trades AND an out-of-sample result that agrees.</p>
              <DataTable caption="Setups" rows={d.patterns.slice(0, 300)} rowKey={(p) => p.keyText} columns={[
                { key: "k", header: "Setup", render: (p) => <span className="ds-small">{keyText(p.keyText)}</span> }, { key: "s", header: "Status", render: (p) => <Code value={p.status} title={p.why} /> },
                { key: "t", header: "Training", render: (p) => win(p.train) }, { key: "v", header: "Validation", render: (p) => win(p.validation) }, { key: "o", header: "Out-of-sample", render: (p) => win(p.test) },
                { key: "e", header: "Excursion (mean favourable / adverse)", render: (p) => (p.train.entered === 0 ? "no trade" : `${fixed(p.train.meanMfeR)} R / ${fixed(p.train.meanMaeR)} R`) },
              ]} />
              {d.patterns.length > 300 && <p className="ds-muted ds-small">Showing the first 300 setups.</p>}
            </>}
            {part === "gaps" && (Object.keys(d.coverage.unverifiableReasons).length + d.notAssessed.length === 0 ? <EmptyState title="No data gap recorded" /> : (
              <ul className="intelligence-plain ds-small">
                {Object.entries(d.coverage.unverifiableReasons).map(([kk, v]) => <li key={kk}>{v} signal{v === 1 ? "" : "s"} unverifiable: {label(kk).toLowerCase()}</li>)}
                {d.notAssessed.map((x2) => <li key={x2}>Not assessed: {x2}</li>)}
              </ul>
            ))}
          </>
        ); }}</Async>
      </div>
    </Panel>
  );
}
