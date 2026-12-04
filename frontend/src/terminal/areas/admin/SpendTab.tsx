"use client";
/**
 * Command Centre · AI & Apify spend (classic Operations Centre "AI & Apify usage" and "Uncertain reservations", read-only here). The one evidenced write, reconciling an uncertain
 * reservation, and the reconciliation ledger live in AI Agents → Spend & monitoring (the same `useReconcile` request); this tab links there and never duplicates the write.
 */
import Link from "next/link";
import { useOpsBudgets, useOpsReservations } from "@/api/opsHooks";
import type { UncertainItemT } from "@/api/opsTypes";
import { Async, Badge, Callout, DataTable, KeyValue } from "@/ds/components";
import { Empty, OpsPanel, usd, when, words } from "./parts";

const atStake = (i: UncertainItemT): number => (i.category === "AI_UNCERTAIN_COST" ? (i.uncertainUsd ?? 0) : i.reservedUsd);

export function SpendTab() {
  const b = useOpsBudgets(), r = useOpsReservations(), bd = b.data, open = (bd?.uncertainSummary.data ?? []).filter((x) => x.category !== "AI_RECONCILED");
  return (
    <div className="ds-grid">
      <OpsPanel title="AI & Apify usage" testId="cc-budgets" health={bd ? (bd.uncertainSummary.state === "UNAVAILABLE" ? "UNAVAILABLE" : open.length ? "DEGRADED" : "HEALTHY") : undefined} asOf={bd?.asOf} onRefresh={() => void b.refetch()}>
        <Async q={b}>{(d) => { const ai = d.ai.data ?? null; return (<>
          <KeyValue rows={[["AI committed (platform, month)", usd(ai?.["platformMonthUsd"])], ["AI actual (provider-reported)", usd(ai?.["platformActualMonthUsd"])], ["AI estimated (never shown as actual)", usd(ai?.["platformEstimatedMonthUsd"])],
            ["AI uncertain (worst case kept)", usd(ai?.["platformUncertainMonthUsd"])], ["AI still reserved", usd(ai?.["platformReservedMonthUsd"])], ["Apify actual (month)", usd(d.news.data?.actualUsd)], ["Apify reserved (month)", usd(d.news.data?.reservedUsd)]]} />
          <DataTable caption="Uncertain and reconciled spend" rows={d.uncertainSummary.data ?? []} rowKey={(x) => `${x.kind}-${x.category}`} empty={<Empty title="No uncertain or reconciled spend" />} columns={[
            { key: "k", header: "Kind", render: (x) => <span className="ds-strong">{x.kind === "NEWS" ? "Apify" : "AI"}</span> },
            { key: "c", header: "Category", render: (x) => <Badge tone={x.category === "AI_RECONCILED" ? "ok" : "warn"}>{words(x.category)}</Badge> },
            { key: "n", header: "Items", num: true, render: (x) => x.n }, { key: "t", header: "Amount", num: true, render: (x) => usd(x.totalUsd) }, { key: "o", header: "Oldest", render: (x) => when(x.oldestAt) },
          ]} />
          <ul className="ds-small cc-bullets">{Object.entries(d.classes).map(([k, v]) => <li key={k}><strong>{k}</strong>: {v}</li>)}</ul>
        </>); }}</Async>
      </OpsPanel>
      <OpsPanel title="Uncertain reservations" testId="cc-reservations" health={r.data ? (r.data.items.length ? "DEGRADED" : "HEALTHY") : undefined} asOf={r.data?.asOf} onRefresh={() => void r.refetch()}>
        <Callout><div><strong>Worst case kept.</strong> Each item stays counted at its worst case until an administrator records provider evidence. Record a decision (with evidence, a reason and the typed confirmation) in <Link href="/admin/ai">AI Agents → Spend &amp; monitoring</Link>, where the reconciliation ledger is also kept.</div></Callout>
        <Async q={r} isEmpty={(d) => d.items.length === 0} empty={<Empty title="Nothing is uncertain">Every AI and Apify reservation is settled or released.</Empty>}>{(d) => (
          <DataTable caption="Uncertain AI and Apify reservations" rows={d.items} rowKey={(x) => `${x.kind}-${x.runId}`} columns={[
            { key: "k", header: "Kind", render: (x) => <><div className="ds-strong">{x.kind === "NEWS" ? "Apify" : "AI"}</div><div className="ds-muted ds-xsmall">{words(x.category)}</div></> },
            { key: "a", header: "Created", render: (x) => when(x.createdAt), sort: (x) => x.createdAt },
            { key: "s", header: "At stake", num: true, render: (x) => usd(atStake(x)), sort: (x) => atStake(x) },
            { key: "o", header: "Owner", render: (x) => <span className="ds-mono ds-xsmall">{x.ownerRef}</span> },
            { key: "e", header: "Evidence on record", render: (x) => <span className="ds-xsmall">{x.kind === "AI" ? `${x.provider ?? "?"}/${x.model ?? "?"} · ${x.attempts.map((y) => `${y.outcome ?? "?"}${y.code ? `:${y.code}` : ""}`).join(", ") || "no attempt"}` : `${x.sourceId ?? "?"} · provider run ${x.externalRunRecorded ? "recorded" : "not recorded"} · run ${x.runStatus ?? "?"}`}</span> },
          ]} />
        )}</Async>
      </OpsPanel>
    </div>
  );
}
