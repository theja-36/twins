"use client";
/** Development/CI gallery of the primitives in every state, with synthetic values only (no request is made). Enabled only by TWINS_ENABLE_DESIGN_GALLERY=true. */
import { useState } from "react";
import { Badge, Button, Card, Chips, Dialog, Empty, KeyValue, Loading, Notice, PageHeader, Seg, SideTag, Stat, Stats, Summary, SummaryRow, Switch, Table, TextField } from "@/design/ui";
import { BrokerConnectionArt, DataFlowArt, DecisionArt, PortfolioArt, ProfitLossArt, RiskShieldArt, SignalArt, TradingChartArt } from "@/design/art";

const ROWS = [{ id: "a", name: "NIFTY 24500 CE", side: "BUY" as const, pnl: "+1,250.00" }, { id: "b", name: "BANKNIFTY 52000 PE", side: "SELL" as const, pnl: "-640.00" }];
export function Gallery() {
  const [seg, setSeg] = useState<"one" | "two">("one"), [chip, setChip] = useState<"all" | "open">("all"), [on, setOn] = useState(false), [dlg, setDlg] = useState(false);
  return (
    <div className="page">
      <PageHeader eyebrow="Design system" title="Components and states" sub="Synthetic examples only. This page is enabled for development and tests." />
      <Card title="Buttons and badges">
        <div className="row"><Button variant="primary">Primary</Button><Button>Default</Button><Button variant="ghost">Ghost</Button><Button variant="approve">Approve</Button><Button variant="danger">Reject</Button><Button disabled>Disabled</Button></div>
        <div className="row"><Badge tone="ok">Healthy</Badge><Badge tone="warn">Waiting</Badge><Badge tone="bad">Failed</Badge><Badge tone="info">Info</Badge><Badge>Off</Badge><SideTag side="BUY" /><SideTag side="SELL" /></div>
      </Card>
      <Stats label="Example figures"><Stat label="Net profit" value="₹12,400.00" tone="up" sub="18 closed trades" /><Stat label="Drawdown" value="₹3,100.00" tone="down" /><Stat label="Win rate" value={null} missing="Not enough trades" /></Stats>
      <Card title="Navigation and controls">
        <Seg label="Example sections" value={seg} onChange={setSeg} items={[{ id: "one", label: "First" }, { id: "two", label: "Second", count: 3 }]} />
        <Chips label="Example filter" value={chip} onChange={setChip} items={[{ id: "all", label: "All" }, { id: "open", label: "Open" }]} />
        <Switch checked={on} onChange={setOn} label="Example switch" />
        <TextField id="g-text" label="Example field" hint="A hint under the field." />
        <Button onClick={() => setDlg(true)}>Open a dialog</Button>
      </Card>
      <SummaryRow label="Example summary blocks">
        <Summary title="Account" value="₹1,20,000.00" valueLabel="Available" side={[["Total", "₹2,00,000.00"], ["Allocated", "₹80,000.00"]]} />
        <Summary title="Today" value={null} valueLabel="Signals waiting" missing="Could not be read" side={[["Open positions", "2"]]} />
      </SummaryRow>
      <Card title="Table" flush><Table caption="Example table" rows={ROWS} rowKey={(r) => r.id} columns={[{ key: "n", header: "Instrument", render: (r) => r.name }, { key: "s", header: "Side", render: (r) => <SideTag side={r.side} /> }, { key: "p", header: "P&L", num: true, render: (r) => r.pnl }]} actions={(r) => <Button size="sm" aria-label={`Open ${r.name}`}>Open</Button>} totals={{ p: "+610.00" }} totalsLabel="Total (example)" /></Card>
      <Card title="Key values"><KeyValue rows={[["Entry", "120.00 – 124.00"], ["Stop-loss", "108.00"]]} /></Card>
      <Card title="Statement"><KeyValue numeric label="Example statement" rows={[["Opening balance", "₹2,00,000.00"], ["Realised", "₹12,400.00"]]} /></Card>
      <Notice tone="warn" title="A notice.">Explains something that needs attention.</Notice>
      <Card title="Empty state"><Empty title="Nothing here yet">The empty state explains what will appear.</Empty></Card>
      <Card title="Line art (decoration only)">
        <div className="stack">
          <div className="row"><TradingChartArt /><SignalArt /><PortfolioArt /><DecisionArt /><RiskShieldArt /><BrokerConnectionArt /><DataFlowArt /><ProfitLossArt /></div>
          <div className="row"><ProfitLossArt trend="up" /><ProfitLossArt trend="down" /><RiskShieldArt tone="ok" /><RiskShieldArt tone="bad" /><BrokerConnectionArt tone="bad" /><BrokerConnectionArt tone="off" /><DataFlowArt tone="bad" /><DataFlowArt tone="off" /></div>
          <div className="row"><SignalArt live /><BrokerConnectionArt tone="ok" /><DataFlowArt tone="ok" /></div>
          <p className="faint small">Blue draws. Green and red appear only with a real state; only a live state loops (third row). Hidden from assistive technology.</p>
        </div>
      </Card>
      <Card title="Empty state with its illustration"><Empty title="No signals yet" icon={<SignalArt />}>They appear here when one is sent.</Empty></Card>
      <Card title="Loading placeholder"><Loading label="Example loading placeholder" /></Card>
      <Dialog open={dlg} title="Example dialog" onClose={() => setDlg(false)} actions={<Button variant="primary" onClick={() => setDlg(false)}>Close</Button>}><p>Dialogs trap focus and close with Escape.</p></Dialog>
    </div>
  );
}
