"use client";
import { useState } from "react";
import { DATA_STATES, type DataState } from "@twins/api-contracts";
import { AvailabilityBadge, DecisionStatusBadge, FreshnessChip, MoneyValue, OrderStatusBadge, PnlValue, PositionStatusBadge, PriceValue, ProvenanceBadge, QtyValue } from "@/ui/badges";
import { Dialog } from "@/ui/dialog";
import { Banner, Button, Field, PageHead, Panel, SectionPanel, Stat } from "@/ui/primitives";
import { DataRegion, PlannedPanel, Skeleton } from "@/ui/state";
import { DataTable } from "@/ui/table";
import { useToast } from "@/ui/toast";
import { FractionBar, RangeMark, SplitBar } from "@/ui/viz";

const SWATCHES = ["bg", "s1", "s2", "s3", "s4", "line", "line2", "line3", "tx", "tx2", "tx3", "heat", "accent", "gain", "loss", "dec", "ord", "pos", "warn", "alert"] as const;

/** Development and CI only (TWINS_ENABLE_DESIGN_GALLERY=true). Synthetic values; every figure is labelled. Used for visual review and the accessibility tests. */
export function DesignGallery() {
  const [open, setOpen] = useState(false), { push } = useToast();
  const rows = [{ id: "1", name: "SAMPLESTEEL", qty: "700", entry: "612.45", res: "3810.00" }, { id: "2", name: "DEMOBANK", qty: "400", entry: "1481.20", res: "-2260.00" }, { id: "3", name: "ACME POWER", qty: "250", entry: "318.90", res: "0.00" }];
  return (
    <>
      <PageHead eyebrow="Design system" title="Components and states"><p>Synthetic, labelled values. Nothing here is data.</p></PageHead>
      <div className="vstack g22">
        <SectionPanel id="g-tok" title="Colour tokens">
          <ul className="plain swatches" aria-label="Colour tokens">{SWATCHES.map((t) => <li key={t}><i className={`sw sw-${t}`} aria-hidden="true" /><span className="mono xs">--{t}</span></li>)}</ul>
          <p className="xs muted m-0 mt-2.5">Every screen takes its colours from these tokens (light only). The administrator console keeps the same blue and is marked by a sidebar on the secondary background and its own label.</p></SectionPanel>
        <SectionPanel id="g-ty" title="Typography">
          <div className="vstack"><h1 className="m-0">Heading one, 28 px</h1><h2 className="m-0">Heading two, 15 px</h2><h3 className="m-0">Heading three, 14 px</h3><p className="m-0">Body text at 14 px. Figures use tabular numerals so columns line up: <span className="num">11,00,920.00</span></p><p className="up m-0">Label, sentence case</p><p className="m-0"><span className="mono">TE7A6ED5D</span> <span className="xs muted">identifiers and codes in the mono face</span></p></div></SectionPanel>
        <SectionPanel id="g-btn" title="Buttons and fields">
          <div className="row mb-3.5"><Button variant="primary">Primary</Button><Button>Default</Button><Button variant="ghost">Ghost</Button><Button variant="danger">Danger</Button><Button disabled>Disabled</Button></div>
          <div className="grid g2"><Field id="g-f1" label="Email" hint="Helper text is linked to the field." defaultValue="trader@example.test" /><Field id="g-f2" label="Reason" error="Please give at least 5 characters." defaultValue="no" /></div></SectionPanel>
        <SectionPanel id="g-kf" title="Key figures">
          <div className="stats"><Stat icon="clock" tone="amber" hot label="Pending decisions" value="3" sub="synthetic value" /><Stat icon="decide" tone="blue" label="Ready for a decision" value="28" sub="synthetic value" /><Stat icon="trend" tone="green" label="Net result" value="not available" missing sub="shown in words when there is no figure" /></div></SectionPanel>
        <SectionPanel id="g-viz" title="Data visualisation">
          <div className="grid g3">
            <div><div className="up mb-2">Split (counts as supplied)</div><SplitBar label="Synthetic outcomes" parts={[{ name: "Wins", count: 14, tone: "gain" }, { name: "Losses", count: 9, tone: "loss" }, { name: "Breakeven", count: 2, tone: "flat" }]} /></div>
            <div><div className="up mb-2">Fraction (0 to 1)</div><FractionBar value={0.56} label="Synthetic rate 0.56" /><div className="xs muted mt-2"><span className="num">0.56</span> of outcomes (synthetic)</div></div>
            <div><div className="up mb-2">Value inside its interval</div><RangeMark value={0.56} lower={0.35} upper={0.75} label="Synthetic value 0.56, interval 0.35 to 0.75" /><div className="xs muted mt-2"><span className="num">0.56</span>, interval <span className="num">0.35</span> to <span className="num">0.75</span> (synthetic)</div></div>
          </div>
          <p className="xs muted m-0 mt-2.5">Every mark is drawn from a value that is also shown as text. Nothing is calculated in the browser.</p></SectionPanel>
        <SectionPanel id="g-sk" title="Loading shapes"><div className="grid g3"><Skeleton /><Skeleton shape="rows" rows={3} /><Skeleton shape="tiles" rows={2} /></div></SectionPanel>
        <SectionPanel id="g-bd" title="Status vocabulary">
          <dl className="kv">
            <dt>Decision</dt><dd><DecisionStatusBadge state="PENDING" /> <DecisionStatusBadge state="APPROVED" /> <DecisionStatusBadge state="EXPIRED" /> <DecisionStatusBadge state="SOMETHING_NEW" /></dd>
            <dt>Order</dt><dd><OrderStatusBadge status="ACCEPTED" /> <OrderStatusBadge status="PARTIALLY_FILLED" /> <OrderStatusBadge status="FILLED" /></dd>
            <dt>Position</dt><dd><PositionStatusBadge status="OPEN" /> <PositionStatusBadge status="CLOSED" /></dd>
            <dt>Provenance</dt><dd><ProvenanceBadge kind="FIXTURE" /> <ProvenanceBadge kind="PAPER" /> <ProvenanceBadge kind="LIVE" /> <ProvenanceBadge kind="UNAVAILABLE" /></dd>
            <dt>Availability</dt><dd><AvailabilityBadge kind="PLANNED" /> <AvailabilityBadge kind="UNAVAILABLE" /> <AvailabilityBadge kind="PARTIAL" /></dd>
            <dt>Freshness</dt><dd><FreshnessChip freshness="CURRENT" asOf="2031-01-06T05:00:00Z" /> <FreshnessChip freshness="STALE" /></dd>
            <dt>Result</dt><dd><PnlValue value="3810.00" /> &nbsp; <PnlValue value="-2260.00" /> &nbsp; <PnlValue value="0.00" /></dd>
            <dt>Money</dt><dd><MoneyValue value="1100920.00" /></dd>
            <dt>Price and quantity</dt><dd><PriceValue value="100.0500000000000000" /> <span className="xs muted">two decimals; the exact value is the title</span> &nbsp; <QtyValue value="4500.00000000" /> <span className="xs muted">every significant digit</span></dd>
          </dl>
          <p className="xs muted m-0 mt-2.5">LIVE is never rendered as LIVE: no live source is verified. Green and red are used only for results and for checks that passed or failed, never for a decision, order or position state.</p></SectionPanel>
        <SectionPanel id="g-tb" title="Table">
          <DataTable caption="Synthetic positions" rows={rows} rowKey={(r) => r.id} selectedKey="1" columns={[{ key: "n", header: "Instrument", render: (r) => <b>{r.name}</b> }, { key: "q", header: "Qty", align: "right", render: (r) => <QtyValue value={r.qty} /> }, { key: "e", header: "Avg entry", align: "right", hideOnMobile: true, render: (r) => <PriceValue value={r.entry} /> }, { key: "r", header: "Realised", align: "right", render: (r) => <PnlValue value={r.res} /> }]} /></SectionPanel>
        <section aria-labelledby="g-st"><h2 id="g-st" className="mb-2.5">The eight data states</h2>
          <div className="grid g2">{DATA_STATES.map((s: DataState) => <Panel key={s} aria-label={`State ${s}`}><div className="up mb-2">{s}</div><DataRegion state={s} what="items" onRetry={() => undefined} unavailableReason="The backend does not provide this yet.">{<div className="small">Content shown when data is present.</div>}</DataRegion></Panel>)}</div></section>
        <SectionPanel id="g-ot" title="Dialog, toast, banner, planned">
          <div className="row mb-3"><Button onClick={() => setOpen(true)}>Open dialog</Button><Button onClick={() => push({ tone: "info", text: "Saved (synthetic message)." })}>Show toast</Button><Button onClick={() => push({ tone: "error", text: "Something failed (synthetic)." })}>Show error toast</Button></div>
          <div className="vstack"><Banner label="PAPER">Simulated fills at fixture prices. Not validated performance.</Banner><PlannedPanel title="A planned capability">States what is missing and who does it today.</PlannedPanel></div></SectionPanel>
      </div>
      <Dialog open={open} onClose={() => setOpen(false)} title="Example dialog" actions={<Button variant="primary" onClick={() => setOpen(false)}>Confirm</Button>}>Focus is trapped in the dialog, Escape closes it, and focus returns to the button that opened it.</Dialog>
    </>
  );
}
