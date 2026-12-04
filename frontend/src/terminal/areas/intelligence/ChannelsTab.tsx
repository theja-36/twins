"use client";
/**
 * Intelligence · Telegram channels (replaces classic src/components/desk/TelegramChannelsScreen.tsx). Read-only: the live channels, their pipeline funnel, each channel's claims in a detail
 * drawer with the historical comparison on request, the Telegram candidates and the imported-history score tables (both loaded on request, as in the classic screen). A claim is what a
 * channel SAID, never a result; reliability is NOT AVAILABLE until real outcomes are resolved, and no channel is ranked.
 */
import { useState } from "react";
import { useChannels } from "@/api/hooks";
import { useArchiveChannels, useChannelClaims, useChannelDetail, useChannelPerformance, useHistoricalMatches, useTgCandidates, useTgPipeline, type TgClaimT } from "@/api/telegramIntelHooks";
import { formatIst } from "@/lib/format";
import { label } from "@/components/desk/parts";
import { Async, Badge, Button, Callout, DataTable, Drawer, EmptyState, Freshness, KeyValue, Metric, Metrics, Panel, SearchInput, Tabs, Toolbar, type Tone } from "@/ds/components";
import { at, fixed, pct } from "./shared";

const HEALTH_TONE: Record<string, Tone> = { ACTIVE: "ok", STALE: "warn", SILENT: "warn", NO_DATA: "off" };
const sum = (o: Record<string, number>): number => Object.values(o).reduce((a, b) => a + b, 0);
const countsText = (o: Record<string, number>): string => (Object.keys(o).length === 0 ? "none" : Object.entries(o).map(([k, v]) => `${label(k).toLowerCase()} ${v}`).join(" · "));
export function claimText(c: TgClaimT): string {
  const x = (c.claim ?? {}) as { action?: string; underlying?: string; strike?: number; optionType?: string; entry?: { type?: string; price?: number | null; low?: number | null; high?: number | null } | null; stopLoss?: number | null; targets?: number[]; expiry?: { status?: string; day?: number; month?: number; year?: number } | null };
  if (c.resultKind !== "claim") return c.resultKind === "ambiguous" ? "ambiguous: not read as a signal" : "unsupported: not a signal TWINS can read";
  const e = x.entry, entry = !e ? "entry not stated" : e.price != null ? `entry ${e.type ?? ""} ${e.price}` : e.low != null && e.high != null ? `entry ${e.low} to ${e.high}` : `entry ${e.type ?? "not stated"}`;
  const ex = x.expiry?.status === "full" ? ` · expiry ${x.expiry.year}-${String(x.expiry.month).padStart(2, "0")}-${String(x.expiry.day).padStart(2, "0")}` : "";
  return `${(x.action ?? "?").toUpperCase()} ${x.underlying ?? "?"}${x.strike ? ` ${x.strike}` : ""}${x.optionType ? ` ${x.optionType}` : ""} · ${entry} · stop ${x.stopLoss ?? "not stated"} · targets ${(x.targets ?? []).join(", ") || "not stated"}${ex}`;
}

export function ChannelsTab() {
  const ch = useChannels(100), pipe = useTgPipeline(), [sel, setSel] = useState<string | null>(null), [health, setHealth] = useState("all"), [text, setText] = useState("");
  const [more, setMore] = useState({ cand: false, arch: false }), cand = useTgCandidates(more.cand), arch = useArchiveChannels(more.arch);
  const list = ch.data?.channels ?? [], needle = text.trim().toLowerCase(), healths = [...new Set(list.map((c) => c.health.status))];
  const shown = list.filter((c) => (health === "all" || c.health.status === health) && (!needle || `${c.name ?? ""} ${c.channel}`.toLowerCase().includes(needle))), chosen = list.find((c) => c.id === sel) ?? null;
  const p = pipe.data;
  return (
    <>
      <Callout>Claims are what channels said; reliability needs resolved real outcomes and is not shown. Read-only.</Callout>
      <Async q={pipe}>{() => p ? (
        <Metrics label="Telegram pipeline">
          <Metric label="Claims received" source="Telegram pipeline (/intelligence/pipeline)" value={String(p.claimsTotal)} />
          <Metric label="Parsed" source="Telegram pipeline" value={String(p.claimsParsed)} />
          <Metric label="Candidates" source="Telegram pipeline" value={String(sum(p.candidates))} />
          <Metric label="Candidacy outcomes" source="Telegram pipeline" value={String(sum(p.byOutcome))} />
          <Metric label="Oldest pending" source="Telegram pipeline" value={p.oldestPendingMinutes === null ? "none" : `${p.oldestPendingMinutes} min`} />
        </Metrics>
      ) : null}</Async>
      <Panel title="Channels" meta={<Freshness at={at(ch.dataUpdatedAt)} staleAfterSec={300} />} flush
        actions={<Toolbar>
          <Tabs label="Channel health" value={`health-${health}`} onChange={(v) => setHealth(v.slice("health-".length))} tabs={[{ id: "health-all", label: "All channels", count: ch.data ? list.length : null }, ...healths.map((h) => ({ id: `health-${h}`, label: label(h), count: list.filter((c) => c.health.status === h).length }))]} />
          <SearchInput label="Search channels" value={text} onChange={(e) => setText(e.target.value)} />
        </Toolbar>}>
        <Async q={ch} isEmpty={(d) => d.channels.length === 0} empty={<EmptyState title="No Telegram channel has delivered a message yet">Connect the bot in the Integration Hub.</EmptyState>}>{() => (
          <DataTable caption="Telegram channels" rows={shown} rowKey={(c) => c.id} onOpen={(c) => setSel(c.id)} selected={sel} empty={<EmptyState title="No channel matches" />} columns={[
            { key: "n", header: "Channel", render: (c) => <><div className="ds-strong">{c.name ?? "Unnamed"}</div><code className="ds-muted ds-mono ds-xsmall">{c.channel}</code></>, sort: (c) => c.name ?? "" },
            { key: "h", header: "Health", render: (c) => <span data-code={c.health.status}><Badge tone={HEALTH_TONE[c.health.status] ?? "off"}>{label(c.health.status)}</Badge></span>, sort: (c) => c.health.status },
            { key: "m", header: "Messages (24 h)", num: true, render: (c) => `${c.messages} (${c.messages24h})`, sort: (c) => c.messages24h },
            { key: "c", header: "Claims", render: (c) => <span className="ds-small">{c.claims.claim} parsed · {c.claims.ambiguous} ambiguous · {c.claims.unsupported} unsupported</span> },
            { key: "l", header: "Last message", render: (c) => <span className="ds-small">{c.lastMessageAt ? formatIst(c.lastMessageAt) : "none"}</span>, sort: (c) => c.lastMessageAt },
          ]} />
        )}</Async>
      </Panel>
      <Panel title="Telegram candidates" actions={!more.cand ? <Button size="sm" onClick={() => setMore((m) => ({ ...m, cand: true }))}>Load Telegram candidates</Button> : null} flush>
        {more.cand ? (
          <Async q={cand} isEmpty={(d) => d.candidates.length === 0} empty={<EmptyState title="No claim has become a candidate" />}>{(d) => (
            <DataTable caption="Telegram candidates" rows={d.candidates} rowKey={(c) => c.id} columns={[
              { key: "s", header: "State", render: (c) => label(c.state), sort: (c) => c.state },
              { key: "u", header: "Instrument", render: (c) => `${c.side ?? "?"} ${c.underlying ?? "?"}${c.strike ? ` ${c.strike}` : ""}${c.optionType ? ` ${c.optionType}` : ""}` },
              { key: "v", header: "Validation", render: (c) => label(c.validationStatus) },
              { key: "t", header: "Thesis", render: (c) => <span className="ds-small">{c.thesis ?? ""}</span> },
              { key: "e", header: "Expires", render: (c) => <span className="ds-small">{formatIst(c.expiresAt)}</span>, sort: (c) => c.expiresAt },
            ]} />
          )}</Async>
        ) : <p className="ds-muted ds-small intelligence-pad">Loaded on request.</p>}
      </Panel>
      <Panel title="Imported history: score tables" actions={!more.arch ? <Button size="sm" onClick={() => setMore((m) => ({ ...m, arch: true }))}>Load score tables</Button> : null} flush>
        <p className="ds-muted ds-small intelligence-pad">From channel exports you imported, scored against historical market data. Not linked to live channels. Small samples are marked by their trust tier, never ranked.</p>
        {more.arch && (
          <Async q={arch} isEmpty={(d) => d.state === "EMPTY"} empty={<EmptyState title="No imported history has been scored yet" />}>{(d) => (
            <>
              <DataTable caption="Imported history score tables" rows={d.scorecards} rowKey={(s) => s.sourceId} columns={[
                { key: "c", header: "Channel (archive label)", render: (s) => s.channelLabel },
                { key: "t", header: "Trust tier", render: (s) => (s.trustTier ? `${s.trustTier.tier} · ${label(s.trustTier.label).toLowerCase()}` : "not rated") },
                { key: "n", header: "Sample (all time)", num: true, render: (s) => String(s.windows.find((w) => w.windowType === "ALL_TIME")?.sampleSize ?? 0) },
                { key: "w", header: "Win rate", num: true, render: (s) => pct(s.windows.find((w) => w.windowType === "ALL_TIME")?.metrics["winRate"] ?? null, 0) },
                { key: "x", header: "Net expectancy (R)", num: true, render: (s) => fixed(s.windows.find((w) => w.windowType === "ALL_TIME")?.metrics["netExpectancyR"] ?? null) },
                { key: "a", header: "Scored", render: (s) => <span className="ds-small">{formatIst(s.asOf)}</span> },
              ]} />
              <p className="ds-muted ds-small intelligence-pad">{d.note}</p>
            </>
          )}</Async>
        )}
      </Panel>
      <Drawer open={!!chosen} title={chosen ? (chosen.name ?? "Unnamed channel") : ""} onClose={() => setSel(null)}>
        {chosen && <ChannelDetail key={chosen.id} id={chosen.id} />}
      </Drawer>
    </>
  );
}

function ChannelDetail({ id }: { id: string }) {
  const det = useChannelDetail(id), perf = useChannelPerformance(id), [kind, setKind] = useState<"" | "claim" | "ambiguous" | "unsupported">(""), cl = useChannelClaims(id, kind), [open, setOpen] = useState<string | null>(null);
  const both = { isLoading: det.isLoading || perf.isLoading, error: det.error ?? perf.error, data: det.data && perf.data ? { c: det.data.channel, p: perf.data } : undefined, refetch: () => { void det.refetch(); void perf.refetch(); } };
  const chosen = (cl.data?.claims ?? []).find((x) => x.id === open);
  return (
    <div className="intelligence-stack" data-testid="tg-channel">
      <Async q={both}>{({ c, p }) => { const f = p.funnel; return (
        <>
          <p className="ds-status"><span data-code={c.health.status}><Badge tone={HEALTH_TONE[c.health.status] ?? "off"}>{label(c.health.status)}</Badge></span><code className="ds-mono ds-xsmall">{c.channel}</code></p>
          <KeyValue rows={[["Claims from", f.firstClaimAt ? formatIst(f.firstClaimAt) : "none"], ["Last claim", f.lastClaimAt ? formatIst(f.lastClaimAt) : "none"], ["Messages in 24 hours", String(c.messages24h)], ["Capture", label(c.health.capture)]]} />
          <Metrics label="What this channel claimed and what the pipeline did">
            <Metric label="Claims" source="Channel performance (server)" value={String(sum(f.claims))} />
            <Metric label="Candidacy" source="Channel performance (server)" value={String(sum(f.candidacy))} />
            <Metric label="Candidates" source="Channel performance (server)" value={String(sum(f.candidates))} />
          </Metrics>
          <KeyValue rows={[["Claims", countsText(f.claims)], ["Candidacy", countsText(f.candidacy)], ["Candidates", countsText(f.candidates)]]} />
          <Callout tone="warn"><span data-testid="tg-no-reliability">Reliability not available: {p.outcomes.reason}. {p.archive.note}.</span></Callout>
        </>
      ); }}</Async>
      <Tabs label="Claim kind" value={`kind-${kind || "all"}`} onChange={(k) => { const v = k.slice("kind-".length); setKind(v === "all" ? "" : (v as typeof kind)); setOpen(null); }} tabs={(["all", "claim", "ambiguous", "unsupported"] as const).map((k) => ({ id: `kind-${k}`, label: k === "all" ? "All" : label(k) }))} />
      <Async q={cl} isEmpty={(d) => d.claims.length === 0} empty={<EmptyState title="No claim of this kind from this channel" />}>{(d) => (
        <DataTable caption="Claims from this channel" rows={d.claims} rowKey={(x) => x.id} onOpen={(x) => setOpen(open === x.id ? null : x.id)} selected={open} columns={[
          { key: "t", header: "Posted", render: (x) => <span className="ds-small">{formatIst(x.messageTimestamp)}</span>, sort: (x) => x.messageTimestamp },
          { key: "k", header: "Read as", render: (x) => label(x.resultKind) },
          { key: "p", header: "Parsed (the channel's words, not a result)", render: (x) => <span className="ds-small">{claimText(x)}</span> },
          { key: "c", header: "Pipeline", render: (x) => <span className="ds-small">{x.candidate ? `candidate ${label(x.candidate.state).toLowerCase()}` : x.candidacy ? label(String(x.candidacy.outcome)).toLowerCase() : "not evaluated"}</span> },
        ]} />
      )}</Async>
      {chosen && (
        <Panel title={`Claim posted ${formatIst(chosen.messageTimestamp)}`}>
          <div data-testid="tg-claim" className="intelligence-stack">
            <p className="ds-muted ds-small">Captured {formatIst(chosen.capturedAt)} ({label(chosen.captureMethod).toLowerCase()})</p>
            <p className="ds-small">{claimText(chosen)}</p>
            {chosen.resultKind === "claim" ? <Matches key={chosen.id} claimId={chosen.id} /> : <p className="ds-muted ds-small">Only a parsed claim is compared with history.</p>}
          </div>
        </Panel>
      )}
    </div>
  );
}

function Matches({ claimId }: { claimId: string }) {
  const [asked, setAsked] = useState(false), q = useHistoricalMatches(asked ? claimId : null);
  if (!asked) return <div><Button onClick={() => setAsked(true)}>Compare with history</Button></div>;
  return (
    <Async q={q}>{(d) => { const a = d.result?.aggregate, notes = d.limitations ?? d.result?.notes ?? []; return (
      <div className="intelligence-stack" data-testid="tg-matches">
        <p className="ds-small"><span data-code={d.state}><Badge tone="info">{label(d.state)}</Badge></span> {d.reason ?? (d.casesConsidered !== undefined ? `${d.casesConsidered} archived cases dated before this claim were considered.` : "")}</p>
        {a && <KeyValue rows={[["Resolved before the claim", `${a.resolved} of ${a.considered} (${a.unresolved} not yet resolved then)`], ["Wins / losses / breakeven", `${a.wins} / ${a.losses} / ${a.breakeven}`],
          ["Win rate", a.winRate === null ? "not measurable" : `${pct(a.winRate, 0)}${a.winRateInterval ? ` (95% interval ${pct(a.winRateInterval.lower, 0)} to ${pct(a.winRateInterval.upper, 0)})` : ""}`], ["Mean R", a.avgR === null ? "not measurable" : fixed(a.avgR)]]} />}
        {d.result && d.result.matches.length > 0 && <DataTable caption="Closest archived cases" rows={d.result.matches} rowKey={(m) => m.caseId} columns={[
          { key: "o", header: "Outcome", render: (m) => <span data-code={m.outcome}><Badge>{label(m.outcome)}</Badge></span> },
          { key: "s", header: "Similarity", num: true, render: (m) => pct(m.similarity, 0), sort: (m) => m.similarity },
          { key: "t", header: "Observed", render: (m) => <span className="ds-small">{formatIst(m.observedAt)}</span> },
          { key: "m", header: "Matched on", render: (m) => <span className="ds-small">{m.matched.join(", ")}</span> },
          { key: "u", header: "Unknown", render: (m) => <span className="ds-small">{m.unknown.join(", ") || "none"}</span> },
        ]} />}
        {notes.length > 0 && <ul className="intelligence-plain ds-muted ds-small">{notes.map((x) => <li key={x}>{x}</li>)}</ul>}
      </div>
    ); }}</Async>
  );
}
