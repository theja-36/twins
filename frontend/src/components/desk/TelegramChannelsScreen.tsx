"use client";
/**
 * TELEGRAM CHANNELS (administrator, D25/D33): the live channels the bot receives, what each channel claimed and what the candidacy pipeline did with it, each parsed claim with its historical
 * association (archived cases dated before the claim and already resolved then), the Telegram candidates, and the imported-history score tables. Read-only. Channel identifiers are masked by the
 * server. A claim is what a channel SAID: never a result; channel reliability is NOT AVAILABLE until real outcomes are resolved, and the screen says so instead of ranking channels.
 */
import { useState } from "react";
import { useChannels } from "@/api/hooks";
import { useArchiveChannels, useChannelClaims, useChannelDetail, useChannelPerformance, useHistoricalMatches, useTgCandidates, useTgPipeline, type TgClaimT } from "@/api/telegramIntelHooks";
import { deriveState } from "@/state/dataState";
import { formatIst } from "@/lib/format";
import { Button, PageHead } from "@/ui/primitives";
import { Figures, FilterTabs, KV2, MasterDetail, Note, RefToolbar, ReviewPanel, RSection, SearchBox, StatusPill, revealDetail } from "@/ui/reference";
import { DataTable } from "@/ui/table";
import { DataRegion } from "@/ui/state";
import { Facts } from "@/ui/workstation";
import { LoadedAt, Section, label } from "./parts";
import { fixed, pct } from "@/components/quant/QuantNav";

const sum = (o: Record<string, number>): number => Object.values(o).reduce((a, b) => a + b, 0);
const countsText = (o: Record<string, number>): string => (Object.keys(o).length === 0 ? "none" : Object.entries(o).map(([k, v]) => `${label(k).toLowerCase()} ${v}`).join(" · "));
function claimText(c: TgClaimT): string {
  const x = (c.claim ?? {}) as { action?: string; underlying?: string; strike?: number; optionType?: string; entry?: { type?: string; price?: number | null; low?: number | null; high?: number | null } | null; stopLoss?: number | null; targets?: number[]; expiry?: { status?: string; day?: number; month?: number; year?: number } | null };
  if (c.resultKind !== "claim") return c.resultKind === "ambiguous" ? "ambiguous: not read as a signal" : "unsupported: not a signal TWINS can read";
  const e = x.entry, entry = !e ? "entry not stated" : e.price != null ? `entry ${e.type ?? ""} ${e.price}` : e.low != null && e.high != null ? `entry ${e.low} to ${e.high}` : `entry ${e.type ?? "not stated"}`;
  const ex = x.expiry?.status === "full" ? ` · expiry ${x.expiry.year}-${String(x.expiry.month).padStart(2, "0")}-${String(x.expiry.day).padStart(2, "0")}` : "";
  return `${(x.action ?? "?").toUpperCase()} ${x.underlying ?? "?"}${x.strike ? ` ${x.strike}` : ""}${x.optionType ? ` ${x.optionType}` : ""} · ${entry} · stop ${x.stopLoss ?? "not stated"} · targets ${(x.targets ?? []).join(", ") || "not stated"}${ex}`;
}

function Matches({ claimId }: { claimId: string }) {
  const [asked, setAsked] = useState(false), q = useHistoricalMatches(asked ? claimId : null), d = q.data, a = d?.result?.aggregate;
  if (!asked) return <Button onClick={() => setAsked(true)}>Compare with history</Button>;
  return (
    <DataRegion state={deriveState({ loading: q.isLoading, error: q.error, hasData: !!d, empty: false })} what="the historical comparison" onRetry={() => void q.refetch()}>
      {d && <div className="grid" data-testid="tg-matches">
        <p className="small"><span className="badge b-neutral" data-code={d.state}>{label(d.state)}</span> {d.reason ?? (d.casesConsidered !== undefined ? `${d.casesConsidered} archived cases dated before this claim were considered.` : "")}</p>
        {a && <Facts label="Historical association" items={[["Resolved before the claim", `${a.resolved} of ${a.considered} (${a.unresolved} not yet resolved then)`], ["Wins / losses / breakeven", `${a.wins} / ${a.losses} / ${a.breakeven}`],
          ["Win rate", a.winRate === null ? "not measurable" : `${pct(a.winRate, 0)}${a.winRateInterval ? ` (95% interval ${pct(a.winRateInterval.lower, 0)} to ${pct(a.winRateInterval.upper, 0)})` : ""}`], ["Mean R", a.avgR === null ? "not measurable" : fixed(a.avgR)]]} />}
        {d.result && d.result.matches.length > 0 && <DataTable wide caption="Closest archived cases" rows={d.result.matches} rowKey={(m) => m.caseId} columns={[
          { key: "o", header: "Outcome", render: (m) => <span className="badge b-neutral" data-code={m.outcome}>{label(m.outcome)}</span> }, { key: "s", header: "Similarity", render: (m) => pct(m.similarity, 0) },
          { key: "t", header: "Observed", render: (m) => <span className="xs">{formatIst(m.observedAt)}</span> }, { key: "m", header: "Matched on", wrap: true, hideOnMobile: true, render: (m) => <span className="xs">{m.matched.join(", ")}</span> },
          { key: "u", header: "Unknown", wrap: true, hideOnMobile: true, render: (m) => <span className="xs">{m.unknown.join(", ") || "none"}</span> }]} />}
        {(d.limitations ?? d.result?.notes ?? []).length > 0 && <ul className="xs muted">{(d.limitations ?? d.result?.notes ?? []).map((n) => <li key={n}>{n}</li>)}</ul>}
      </div>}
    </DataRegion>
  );
}

function ChannelDetail({ id, onClose }: { id: string; onClose: () => void }) {
  const det = useChannelDetail(id), perf = useChannelPerformance(id), [kind, setKind] = useState<"" | "claim" | "ambiguous" | "unsupported">(""), cl = useChannelClaims(id, kind), [open, setOpen] = useState<string | null>(null);
  const c = det.data?.channel, f = perf.data?.funnel, rows = cl.data?.claims ?? [], chosen = rows.find((x) => x.id === open);
  return (
    <ReviewPanel kind="Channel Review" label="Channel review" testId="tg-channel" onBack={onClose} backLabel="Close the channel" status={c ? <StatusPill tone={c.health.status === "ACTIVE" ? "ok" : c.health.status === "SILENT" || c.health.status === "STALE" ? "pending" : "neutral"}><span data-code={c.health.status}>{label(c.health.status)}</span></StatusPill> : undefined}
      title={c ? (c.name ?? "Unnamed channel") : "Loading the channel…"} meta={c ? <code className="xs">{c.channel}</code> : undefined}>
      <DataRegion state={deriveState({ loading: det.isLoading || perf.isLoading, error: det.error ?? perf.error, hasData: !!c && !!f, empty: false })} what="the channel" onRetry={() => { void det.refetch(); void perf.refetch(); }}>
        {c && f && <>
          <RSection n={1} icon="send" title="Channel overview" as="h3">
            <KV2 label="Channel facts" items={[["Claims from", f.firstClaimAt ? formatIst(f.firstClaimAt) : "none"], ["Last claim", f.lastClaimAt ? formatIst(f.lastClaimAt) : "none"], ["Messages in 24 hours", String(c.messages24h)], ["Capture", label(c.health.capture)]]} />
          </RSection>
          <RSection n={2} icon="target" title="Claims and pipeline" as="h3">
            <Figures label="What this channel claimed and what the pipeline did" items={[{ label: "Claims", value: <span className="num">{sum(f.claims)}</span> }, { label: "Candidacy", value: <span className="num">{sum(f.candidacy)}</span> }, { label: "Candidates", value: <span className="num">{sum(f.candidates)}</span> }]} />
            <KV2 label="Breakdown" cols={1} items={[["Claims", countsText(f.claims)], ["Candidacy", countsText(f.candidacy)], ["Candidates", countsText(f.candidates)]]} />
          </RSection>
          <RSection n={3} icon="scale" title="Reliability" as="h3"><Note tone="pending"><span data-testid="tg-no-reliability">Reliability not available: {perf.data?.outcomes.reason}. {perf.data?.archive.note}.</span></Note></RSection>
        </>}
      </DataRegion>
      <RSection n={4} icon="list" title="Claims" as="h3">
      <div className="seg" role="group" aria-label="Claim kind">{(["", "claim", "ambiguous", "unsupported"] as const).map((k) => <button key={k || "all"} type="button" className="segbtn" aria-pressed={kind === k} onClick={() => { setKind(k); setOpen(null); }}>{k ? label(k) : "All"}</button>)}</div>
      <DataRegion state={deriveState({ loading: cl.isLoading, error: cl.error, hasData: !!cl.data, empty: rows.length === 0 })} what="claims" emptyHint="No claim of this kind from this channel." onRetry={() => void cl.refetch()}>
        <DataTable wide caption="Claims from this channel" rows={rows} rowKey={(x) => x.id} selectedKey={open ?? undefined} columns={[
          { key: "t", header: "Posted", render: (x) => <span className="xs">{formatIst(x.messageTimestamp)}</span> }, { key: "k", header: "Read as", render: (x) => label(x.resultKind) },
          { key: "p", header: "Parsed (the channel's words, not a result)", wrap: true, render: (x) => <span className="xs">{claimText(x)}</span> },
          { key: "c", header: "Pipeline", hideOnMobile: true, render: (x) => <span className="xs">{x.candidate ? `candidate ${label(x.candidate.state).toLowerCase()}` : x.candidacy ? label(String(x.candidacy.outcome)).toLowerCase() : "not evaluated"}</span> },
          { key: "o", header: "Open", render: (x) => <Button onClick={() => setOpen(open === x.id ? null : x.id)} aria-expanded={open === x.id} aria-label={`${open === x.id ? "Close" : "Open"} claim posted ${formatIst(x.messageTimestamp)}`}>{open === x.id ? "Close" : "Open"}</Button> }]} />
      </DataRegion>
      {chosen && <div className="grid" data-testid="tg-claim"><h4 className="small">Claim posted {formatIst(chosen.messageTimestamp)}, captured {formatIst(chosen.capturedAt)} ({label(chosen.captureMethod).toLowerCase()})</h4><p className="small">{claimText(chosen)}</p>{chosen.resultKind === "claim" ? <Matches key={chosen.id} claimId={chosen.id} /> : <p className="xs muted">Only a parsed claim is compared with history.</p>}</div>}
      </RSection>
    </ReviewPanel>
  );
}

export function TelegramChannelsScreen() {
  const ch = useChannels(100), pipe = useTgPipeline(), [sel, setSel] = useState<string | null>(null), [more, setMore] = useState({ cand: false, arch: false }), cand = useTgCandidates(more.cand), arch = useArchiveChannels(more.arch);
  const list = ch.data?.channels ?? [], p = pipe.data, [health, setHealth] = useState<string>("all"), [text, setText] = useState(""), needle = text.trim().toLowerCase();
  const healths = [...new Set(list.map((c) => c.health.status))], shown = list.filter((c) => (health === "all" || c.health.status === health) && (!needle || `${c.name ?? ""} ${c.channel}`.toLowerCase().includes(needle)));
  return (
    <>
      <PageHead eyebrow="Intelligence" title="Telegram channels" art="source-monitoring" subtitle="What each live channel claimed and what the candidacy pipeline did with it." status={<span className="badge b-neutral">Read-only</span>} facts={<span className="small">Claims are what channels said; reliability needs resolved real outcomes and is not shown.</span>}>
        <p>The channels the bot receives, what each one claimed, what the candidacy pipeline did with it, and how each claim compares with archived history known at its time.</p>
      </PageHead>
      <RefToolbar label="Channel filters" tabs={<FilterTabs label="Channel health" value={health} onChange={(v) => setHealth(v)} items={[{ id: "all", label: "All channels", count: ch.data ? list.length : null }, ...healths.map((h) => ({ id: h, label: label(h), count: list.filter((c) => c.health.status === h).length, tone: (h === "ACTIVE" ? "ok" : h === "SILENT" || h === "STALE" ? "pending" : "neutral") as "ok" | "pending" | "neutral" }))]} />}>
        <SearchBox id="tg-q" label="Search channels" placeholder="Search channels…" value={text} onChange={setText} />
      </RefToolbar>
      <div className="grid">
        <DataRegion state={deriveState({ loading: pipe.isLoading, error: pipe.error, hasData: !!p, empty: false })} what="the pipeline" onRetry={() => void pipe.refetch()}>
          {p && <Figures label="Telegram pipeline" items={[
            { label: "Claims received", value: <span className="num">{p.claimsTotal}</span>, testId: "tg-fig-claims" }, { label: "Parsed", value: <span className="num">{p.claimsParsed}</span> },
            { label: "Candidates", value: <span className="num">{sum(p.candidates)}</span> }, { label: "Candidacy outcomes", value: <span className="num">{sum(p.byOutcome)}</span> },
            { label: "Oldest pending", value: p.oldestPendingMinutes === null ? "none" : <span className="num">{p.oldestPendingMinutes} min</span>, tone: p.oldestPendingMinutes === null ? "muted" : "warn" },
          ]} />}
        </DataRegion>
        <MasterDetail wide listLabel="Telegram channels" detailId="tg-review" list={
          <RSection n={1} icon="send" title="Channels" id="tg-ch" className="page-block" aside={<LoadedAt updatedAt={ch.dataUpdatedAt} />}>
            <DataRegion state={deriveState({ loading: ch.isLoading, error: ch.error, hasData: !!ch.data, empty: list.length === 0 })} what="channels" emptyHint="No Telegram channel has delivered a message yet. Connect the bot in the Integration Hub." onRetry={() => void ch.refetch()}>
              {shown.length === 0 ? <p className="small muted m-0" role="status">No channel matches.</p> : <DataTable wide caption="Telegram channels" rows={shown} rowKey={(c) => c.id} selectedKey={sel ?? undefined} columns={[
                { key: "n", header: "Channel", wrap: true, render: (c) => <><b>{c.name ?? "Unnamed"}</b> <code className="xs">{c.channel}</code></> }, { key: "o", header: "Open", render: (c) => <Button onClick={() => { setSel(sel === c.id ? null : c.id); revealDetail("tg-review"); }} aria-expanded={sel === c.id} aria-label={`${sel === c.id ? "Close" : "Open"} channel ${c.channel}`}>{sel === c.id ? "Close" : "Open"}</Button> },
                { key: "h", header: "Health", render: (c) => <span className="badge b-neutral" data-code={c.health.status}>{label(c.health.status)}</span> },
                { key: "m", header: "Messages (24 h)", render: (c) => `${c.messages} (${c.messages24h})` }, { key: "c", header: "Claims", hideOnMobile: true, render: (c) => `${c.claims.claim} parsed · ${c.claims.ambiguous} ambiguous · ${c.claims.unsupported} unsupported` },
                { key: "l", header: "Last message", hideOnMobile: true, render: (c) => <span className="xs">{c.lastMessageAt ? formatIst(c.lastMessageAt) : "none"}</span> }]} />}
            </DataRegion>
          </RSection>
        } detail={sel ? <ChannelDetail key={sel} id={sel} onClose={() => setSel(null)} /> : <p className="rempty">Open a channel to review what it claimed and what the pipeline did with it.</p>} />
        <Section id="tg-cand" title="Telegram candidates" folded>
          {!more.cand ? <Button onClick={() => setMore((m) => ({ ...m, cand: true }))}>Load Telegram candidates</Button> : (
            <DataRegion state={deriveState({ loading: cand.isLoading, error: cand.error, hasData: !!cand.data, empty: (cand.data?.candidates.length ?? 0) === 0 })} what="Telegram candidates" emptyHint="No claim has become a candidate." onRetry={() => void cand.refetch()}>
              <DataTable wide caption="Telegram candidates" rows={cand.data?.candidates ?? []} rowKey={(c) => c.id} columns={[{ key: "s", header: "State", render: (c) => label(c.state) }, { key: "u", header: "Instrument", render: (c) => `${c.side ?? "?"} ${c.underlying ?? "?"}${c.strike ? ` ${c.strike}` : ""}${c.optionType ? ` ${c.optionType}` : ""}` },
                { key: "v", header: "Validation", render: (c) => label(c.validationStatus) }, { key: "t", header: "Thesis", wrap: true, hideOnMobile: true, render: (c) => <span className="xs">{c.thesis ?? ""}</span> }, { key: "e", header: "Expires", hideOnMobile: true, render: (c) => <span className="xs">{formatIst(c.expiresAt)}</span> }]} />
            </DataRegion>)}
        </Section>
        <Section id="tg-arch" title="Imported history: score tables" folded>
          <p className="xs muted">From channel exports you imported, scored against historical market data. Not linked to live channels. Small samples are marked by their trust tier, never ranked.</p>
          {!more.arch ? <Button onClick={() => setMore((m) => ({ ...m, arch: true }))}>Load score tables</Button> : (
            <DataRegion state={deriveState({ loading: arch.isLoading, error: arch.error, hasData: !!arch.data, empty: arch.data?.state === "EMPTY" })} what="score tables" emptyHint="No imported history has been scored yet." onRetry={() => void arch.refetch()}>
              <DataTable wide caption="Imported history score tables" rows={arch.data?.scorecards ?? []} rowKey={(s) => s.sourceId} columns={[{ key: "c", header: "Channel (archive label)", wrap: true, render: (s) => s.channelLabel }, { key: "t", header: "Trust tier", render: (s) => (s.trustTier ? `${s.trustTier.tier} · ${label(s.trustTier.label).toLowerCase()}` : "not rated") },
                { key: "n", header: "Sample (all time)", render: (s) => String(s.windows.find((w) => w.windowType === "ALL_TIME")?.sampleSize ?? 0) }, { key: "w", header: "Win rate", render: (s) => pct(s.windows.find((w) => w.windowType === "ALL_TIME")?.metrics["winRate"] ?? null, 0) },
                { key: "x", header: "Net expectancy (R)", hideOnMobile: true, render: (s) => fixed(s.windows.find((w) => w.windowType === "ALL_TIME")?.metrics["netExpectancyR"] ?? null) }, { key: "a", header: "Scored", hideOnMobile: true, render: (s) => <span className="xs">{formatIst(s.asOf)}</span> }]} />
              <p className="xs muted">{arch.data?.note}</p>
            </DataRegion>)}
        </Section>
      </div>
    </>
  );
}
