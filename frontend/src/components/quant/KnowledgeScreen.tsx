"use client";
/**
 * D32 HISTORICAL SIGNAL INTELLIGENCE (administrator). A learned model built from replayed channel histories: what was collected, what the replay could verify, the chronological train / validation /
 * out-of-sample split, each channel's strategy fingerprint, and performance per channel x strategy x regime with training and out-of-sample results apart. Publishing a model (with a reason) lets the
 * research agents cite it as evidence for independently found opportunities; it never creates a strategy, changes a risk rule, sizes, approves or orders. Every figure is the server's.
 * Simple by default: the headline figures and the publish decision; the tables fold open.
 */
import { useState } from "react";
import { useBuildKnowledge, useKnowledge, useKnowledgeDecision, useKnowledgeModel, useSignalSets } from "@/api/quantIntelHooks";
import type { KnowledgeDetailT, KnowledgeModelT, KnowledgeStatsT } from "@/api/quantIntelTypes";
import { deriveState } from "@/state/dataState";
import { formatIst } from "@/lib/format";
import { Banner, Button, Explain, Field, PageHead, Stat } from "@/ui/primitives";
import { DataTable } from "@/ui/table";
import { DataRegion } from "@/ui/state";
import { Facts, KeyFigures, Split } from "@/ui/workstation";
import { LoadedAt, Section, label } from "@/components/desk/parts";
import { ErrorNote, ProvenanceBadge } from "./parts";
import { Code, Hash, QuantNav, ResearchOnly, fixed, pct } from "./QuantNav";

const period = (a: string | null, b: string | null): string => (a && b ? `${formatIst(a)} to ${formatIst(b)}` : "no dated signal");
const win = (s: KnowledgeStatsT): string => (s.entered === 0 ? "no trade" : `${pct(s.winRate)} (${s.wins} of ${s.entered})`);
const meanR = (s: KnowledgeStatsT): string => (s.entered === 0 ? "no trade" : `${fixed(s.meanR)} R (lower bound ${fixed(s.meanRLower)})`);
const keyText = (k: string): string => k.split("|").slice(1).map((p) => p.replace("=", " ")).join(" · ");

function BuildForm() {
  const sets = useSignalSets(), build = useBuildKnowledge(), [name, setName] = useState(""), [chosen, setChosen] = useState<ReadonlySet<string>>(new Set()), [msg, setMsg] = useState<string | null>(null);
  const list = sets.data?.sets ?? [], ready = name.trim() !== "" && chosen.size > 0 && chosen.size <= 10 && !build.isPending;
  const toggle = (id: string) => setChosen((cur) => { const n = new Set(cur); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  return (
    <form className="grid" aria-label="Build a model" onSubmit={(e) => { e.preventDefault(); if (!ready) return; setMsg(null);
      build.mutate({ name: name.trim(), setIds: [...chosen] }, { onSuccess: (r) => setMsg(r.created ? `Built "${r.model.name}" from ${r.model.summary.coverage.samples} scored signals.` : `The same histories and replays already gave "${r.model.name}": nothing new was stored.`) }); }}>
      <Explain className="xs muted">Each history is read through its latest completed replay: every signal measured against market bars with realistic fills and charges. A channel&apos;s own claims are never used, and a signal the replay could not verify stays unverifiable.</Explain>
      <DataRegion state={deriveState({ loading: sets.isLoading, error: sets.error, hasData: !!sets.data, empty: list.length === 0, privateRoute: true })} what="signal histories" emptyHint="No signal history yet. Import and replay one in Telegram intelligence first." onRetry={() => void sets.refetch()}>
        <fieldset className="grid"><legend className="small">Histories to learn from (up to 10)</legend>
          {list.map((s) => <label key={s.id} className="cluster small"><input type="checkbox" checked={chosen.has(s.id)} onChange={() => toggle(s.id)} /> {s.name} <ProvenanceBadge value={s.provenance} /></label>)}
        </fieldset>
      </DataRegion>
      <Field id="kn-name" label="Name for this model" value={name} maxLength={80} onChange={(e) => setName(e.target.value)} />
      <div><Button type="submit" variant="primary" disabled={!ready}>Build model</Button></div>
      {build.isPending && <p role="status" className="small">Learning from the replayed signals…</p>}
      {msg && <p role="status" className="small" data-testid="kn-built"><b>{msg}</b></p>}
      {build.isError && <ErrorNote e={build.error} />}
    </form>
  );
}

function Decision({ m, published }: { m: KnowledgeModelT; published: boolean }) {
  const kind = published ? "withdraw" : "publish", act = useKnowledgeDecision(kind), [reason, setReason] = useState(""), real = m.provenance === "REAL";
  if (!published && !real) return <Banner tone="info" label="NOT PUBLISHABLE"><span data-testid="kn-not-real">This model was built from {label(m.provenance).toLowerCase()} histories. Only a model built entirely from real channel histories can reach the research agents.</span></Banner>;
  return (
    <form className="grid" aria-label={published ? "Withdraw this model" : "Publish this model"} onSubmit={(e) => { e.preventDefault(); if (reason.trim().length < 5) return; act.mutate({ id: m.id, reason: reason.trim() }, { onSuccess: () => setReason("") }); }}>
      <p className="small">{published
        ? "The research agents cite this model now. Withdrawing sets every pattern to \"not enough evidence\" for them; the model and its history stay."
        : "Publishing lets the research agents cite this model's training results for independently found opportunities, with its out-of-sample status. It changes no strategy, risk rule or size, and it replaces any model published before."}</p>
      <Field id={`kn-reason-${kind}`} label="Your reason (at least 5 characters)" value={reason} maxLength={400} onChange={(e) => setReason(e.target.value)} />
      <div><Button type="submit" variant={published ? "default" : "primary"} disabled={reason.trim().length < 5 || act.isPending}>{published ? "Withdraw from research agents" : "Publish to research agents"}</Button></div>
      {act.isSuccess && <p role="status" className="small" data-testid="kn-decided"><b>{act.data.publication.action === "PUBLISHED" ? "Published." : "Withdrawn."}</b></p>}
      {act.isError && <ErrorNote e={act.error} />}
    </form>
  );
}

function ModelDetail({ m }: { m: KnowledgeModelT }) {
  const q = useKnowledgeModel(m.id), d: KnowledgeDetailT["model"] | undefined = q.data?.model.model, c = m.summary.coverage, sp = m.summary.split;
  return (
    <div className="grid" data-testid="kn-detail">
      <h3 className="small">{m.name} <ProvenanceBadge value={m.provenance} /> {m.published && <span className="badge b-ok" data-code="PUBLISHED">Published</span>}</h3>
      <KeyFigures label="What the model learned from">
        <Stat icon="trend" tone="green" label="Signals scored" value={<span className="num">{c.samples}</span>} sub={`${c.channels} channel${c.channels === 1 ? "" : "s"}`} />
        <Stat icon="candles" tone="blue" label="Entered" value={<span className="num">{c.entered}</span>} sub="filled at a realistic price" />
        <Stat icon="alert" tone="amber" label="No entry" value={<span className="num">{c.noEntry}</span>} sub="price never reached" />
        <Stat icon="alert" tone="amber" label="Unverifiable" value={<span className="num">{c.unverifiable}</span>} sub="never a win or a loss" hot={c.unverifiable > 0} />
        <Stat icon="book" tone="grey" label="Patterns with enough evidence" value={<span className="num">{m.summary.patterns.sufficient}</span>} sub={`of ${m.summary.patterns.total}`} />
      </KeyFigures>
      <Facts label="How it was learned" items={[
        ["Period", period(c.first, c.last)],
        ["Chronological split", <span key="s" className="xs">training {sp.counts.TRAIN} · validation {sp.counts.VALIDATION} · out-of-sample {sp.counts.TEST} · {sp.purged} set aside at a boundary (their trade was still open)</span>],
        ["Training ends", sp.trainEnd ? formatIst(sp.trainEnd) : "not enough signals"], ["Validation ends", sp.validationEnd ? formatIst(sp.validationEnd) : "not enough signals"],
        ["Sources", <span key="src" className="xs">{m.sources.map((s) => `${s.setName} (${s.channel}): ${s.scored} of ${s.signals} scored, replay ${s.strategyName} v${s.strategyVersion}`).join("; ")}</span>],
        ["Algorithm", <span key="a" className="xs">{m.algorithmVersion} · inputs <Hash value={m.datasetSha256} /></span>],
      ]} />
      <Decision m={m} published={m.published} />
      <DataRegion state={deriveState({ loading: q.isLoading, error: q.error, hasData: !!q.data, empty: false, privateRoute: true })} what="the model" onRetry={() => void q.refetch()}>
        {d && <>
          <Section id="kn-table" title="Performance by channel, strategy and market regime" folded>
            <p className="xs muted">Training and out-of-sample results side by side. A thin cell has too few trades to compare and is never ranked.</p>
            <DataTable wide caption="Channel, strategy and regime" rows={d.table} rowKey={(r) => `${r.channel}|${r.strategy}|${r.regime}`} columns={[
              { key: "c", header: "Channel", wrap: true, render: (r) => r.channel }, { key: "s", header: "Strategy", render: (r) => label(r.strategy) }, { key: "g", header: "Regime", render: (r) => label(r.regime) },
              { key: "t", header: "Training win rate", render: (r) => win(r.train) }, { key: "tr", header: "Training mean", hideOnMobile: true, render: (r) => meanR(r.train) },
              { key: "o", header: "Out-of-sample win rate", render: (r) => win(r.outOfSample) }, { key: "or", header: "Out-of-sample mean", hideOnMobile: true, render: (r) => meanR(r.outOfSample) },
              { key: "n", header: "Sample", render: (r) => (r.thin ? <span className="badge b-warn" data-code="THIN">Too few</span> : <span className="badge b-neutral" data-code="OK">Enough</span>) }]} />
          </Section>
          <Section id="kn-channels" title="Channel fingerprints" folded>
            <p className="xs muted">A hypothesis about each channel&apos;s style from what its messages and the market showed, with the evidence. Event-driven styles are not inferred.</p>
            <DataTable wide caption="Channel fingerprints" rows={d.channels} rowKey={(r) => r.channel} columns={[
              { key: "c", header: "Channel", wrap: true, render: (r) => r.channel }, { key: "n", header: "Signals", render: (r) => `${r.scored} scored of ${r.signals}` },
              { key: "d", header: "Dominant style", render: (r) => (r.dominant ? <>{label(r.dominant)} <span className="xs muted">{pct(r.dominantShare, 0)}</span></> : <span className="muted">none clear</span>) },
              { key: "m", header: "Mix", wrap: true, hideOnMobile: true, render: (r) => <span className="xs">{Object.entries(r.mix).map(([k, v]) => `${label(k)} ${pct(v, 0)}`).join(" · ")}</span> }, { key: "w", header: "Note", wrap: true, render: (r) => <span className="xs">{r.note}</span> }]} />
          </Section>
          <Section id="kn-patterns" title={`Setups learned (${d.patterns.length})`} folded>
            <p className="xs muted">The same setup keys the research agents use for every candidate. &quot;Enough evidence&quot; needs enough training trades AND an out-of-sample result that agrees.</p>
            <DataTable wide caption="Setups" rows={d.patterns.slice(0, 300)} rowKey={(p) => p.keyText} columns={[
              { key: "k", header: "Setup", wrap: true, render: (p) => <span className="xs">{keyText(p.keyText)}</span> }, { key: "s", header: "Status", render: (p) => <Code value={p.status} title={p.why} /> },
              { key: "t", header: "Training", render: (p) => win(p.train) }, { key: "v", header: "Validation", hideOnMobile: true, render: (p) => win(p.validation) }, { key: "o", header: "Out-of-sample", render: (p) => win(p.test) },
              { key: "e", header: "Excursion (mean favourable / adverse)", hideOnMobile: true, render: (p) => (p.train.entered === 0 ? "no trade" : `${fixed(p.train.meanMfeR)} R / ${fixed(p.train.meanMaeR)} R`) }]} />
            {d.patterns.length > 300 && <p className="xs muted">Showing the first 300 setups.</p>}
          </Section>
          <Section id="kn-gaps" title="Data gaps" folded>
            <ul className="small">
              {Object.entries(d.coverage.unverifiableReasons).map(([k, v]) => <li key={k}>{v} signal{v === 1 ? "" : "s"} unverifiable: {label(k).toLowerCase()}</li>)}
              {d.notAssessed.map((x) => <li key={x}>Not assessed: {x}</li>)}
            </ul>
          </Section>
        </>}
      </DataRegion>
    </div>
  );
}

export function KnowledgeScreen() {
  const k = useKnowledge(), [sel, setSel] = useState<string | null>(null), models = k.data?.models ?? [], chosen = models.find((m) => m.id === sel), live = models.find((m) => m.published);
  return (
    <>
      <PageHead eyebrow="Research workspace" title="Historical signal intelligence" art="knowledge-graph" subtitle="What replayed channel histories teach, checked out of sample." status={<span className="badge b-neutral">Research only</span>}
        facts={<span className="small" data-testid="kn-live">{live ? <>Research agents cite <b>{live.name}</b>.</> : "No model is published: the research agents report historical evidence as unavailable."}</span>}>
        <p>Learn from replayed channel histories which setups held up out of sample, in which market regimes, and for which channels. Telegram is one input: a published model only adds evidence to opportunities TWINS finds on its own.</p>
      </PageHead>
      <QuantNav current="/quant/knowledge" />
      <div className="grid">
        <ResearchOnly>Results describe how signals would have fared on past data with realistic fills and charges. Channel performance is kept apart from independently verified strategy performance. Nothing here sizes, approves or places a trade.</ResearchOnly>
        <Split sideLabel="Build" side={<Section id="kn-build" title="Build a model"><BuildForm /></Section>}>
          <Section id="kn-models" title="Models" aside={<LoadedAt updatedAt={k.dataUpdatedAt} />}>
            <DataRegion state={deriveState({ loading: k.isLoading, error: k.error, hasData: !!k.data, empty: models.length === 0, privateRoute: true })} what="models" emptyHint="No model yet. Build one from your replayed histories: nothing is learned until then." onRetry={() => void k.refetch()}>
              <DataTable wide caption="Models" rows={models} rowKey={(m) => m.id} selectedKey={sel ?? undefined} columns={[
                { key: "n", header: "Model", wrap: true, render: (m) => <><b>{m.name}</b> {m.published && <span className="badge b-ok" data-code="PUBLISHED">Published</span>}</> }, { key: "p", header: "Content", render: (m) => <ProvenanceBadge value={m.provenance} /> },
                { key: "s", header: "Signals scored", render: (m) => m.summary.coverage.samples }, { key: "e", header: "Setups with enough evidence", render: (m) => `${m.summary.patterns.sufficient} of ${m.summary.patterns.total}` },
                { key: "c", header: "Built", hideOnMobile: true, render: (m) => <span className="xs">{formatIst(m.createdAt)}</span> },
                { key: "x", header: "Open", render: (m) => <Button onClick={() => setSel(sel === m.id ? null : m.id)} aria-expanded={sel === m.id} aria-label={`${sel === m.id ? "Close" : "Open"} ${m.name}`}>{sel === m.id ? "Close" : "Open"}</Button> }]} />
            </DataRegion>
            {chosen && <ModelDetail key={chosen.id} m={chosen} />}
          </Section>
          {(k.data?.publications.length ?? 0) > 0 && <Section id="kn-pubs" title="Publication history" folded>
            <DataTable wide caption="Publication history" rows={k.data?.publications ?? []} rowKey={(p) => p.id} columns={[
              { key: "a", header: "Decision", render: (p) => <Code value={p.action} /> }, { key: "m", header: "Model", render: (p) => models.find((m) => m.id === p.modelId)?.name ?? p.modelId.slice(0, 8) },
              { key: "r", header: "Reason", wrap: true, render: (p) => <span className="xs">{p.reason}</span> }, { key: "t", header: "When", render: (p) => <span className="xs">{formatIst(p.createdAt)}</span> }]} />
          </Section>}
        </Split>
      </div>
    </>
  );
}
