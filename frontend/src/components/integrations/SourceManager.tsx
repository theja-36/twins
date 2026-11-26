"use client";
import { useMemo, useRef, useState } from "react";
import { newIdempotencyKey } from "@/api/approvalHooks";
import { useCreateIntegration } from "@/api/integrationHooks";
import { newsCode, newsError, useNewsAction, useNewsApprovals, useNewsErrors, useNewsRuns, useNewsSources, type NewsRunT, type NewsSourceT } from "@/api/newsHooks";
import { deriveState } from "@/state/dataState";
import { formatIst } from "@/lib/format";
import { Banner, Button, Field } from "@/ui/primitives";
import { Dialog } from "@/ui/dialog";
import { DataTable } from "@/ui/table";
import { DataRegion } from "@/ui/state";
import { LoadedAt, Section, label } from "@/components/desk/parts";
import { ProvenanceBadge2, SummaryBadge } from "./badges";
import { Explain } from "@/ui/primitives";
import { SourceLifecycleBadge, SourceLifecyclePanel } from "./SourceLifecycle";
import { ActorDiscovery } from "./ActorDiscovery";

const LICENCE: Record<string, { text: string; cls: string }> = { APPROVED_TERMS: { text: "Terms approved", cls: "b-ok" }, UNKNOWN: { text: "Licence UNKNOWN: not approved", cls: "b-warn" }, LICENCE_REQUIRED: { text: "Licence required: none held", cls: "b-na" }, NOT_PERMITTED: { text: "Not permitted", cls: "b-na" } };
const RUN_CLS: Record<string, string> = { SUCCEEDED: "b-ok", PARTIAL: "b-warn", FAILED: "b-warn", BLOCKED: "b-na", RUNNING: "b-neutral" };
const usd = (n: number | null): string => (n === null ? "not reported" : `$${n.toFixed(4)}`);
function ErrorLine({ e }: { e: unknown }) { const x = newsError(e); return <Banner tone="info" label={x.title.toUpperCase()}>{x.detail}</Banner>; }

function Connection({ src, conn, onClose }: { src: NewsSourceT; conn: NewsSourceT["connections"][number]; onClose: () => void }) {
  const runs = useNewsRuns(conn.id), errs = useNewsErrors(conn.id), appr = useNewsApprovals(conn.id), act = useNewsAction(), key = useRef(newIdempotencyKey());
  const web = src.id === "web-crawl", apify = src.id === "apify", [actor, setActor] = useState({ actorId: "", input: "{}", title: "title", url: "url", publishedAt: "publishedAt", summary: "", maxItems: "50", maxCostUsd: "0.50", timeoutSecs: "120" }), [pick, setPick] = useState(""), [msg, setMsg] = useState<string | null>(null), [parseErr, setParseErr] = useState<string | null>(null);
  const approved = (appr.data?.approvals ?? []).filter((a) => a.kind === "ACTOR" && a.status === "APPROVED");
  const go = (path: string, body: Record<string, unknown>, ok: string) => { setMsg(null); act.mutate({ id: conn.id, path, body }, { onSuccess: (r) => { setMsg(r.run ? `Run ${r.run.status.toLowerCase()}${r.created === false ? " (existing run for this request)" : ""}. ${newsCode(r.run.errorCode)}` : ok); key.current = newIdempotencyKey(); } }); };
  const submitActor = (e: React.FormEvent) => {
    e.preventDefault(); setParseErr(null); let input: unknown; try { input = JSON.parse(actor.input); } catch { setParseErr("The input must be valid JSON."); return; }
    if (typeof input !== "object" || input === null || Array.isArray(input)) { setParseErr("The input must be a JSON object."); return; }
    go("actor-request", { apifyActor: actor.actorId.trim(), input, outputMap: { title: actor.title, url: actor.url, publishedAt: actor.publishedAt, ...(actor.summary ? { summary: actor.summary } : {}) }, maxItems: Number(actor.maxItems), maxCostUsd: Number(actor.maxCostUsd), timeoutSecs: Number(actor.timeoutSecs) }, "Approval requested. Nothing runs until an administrator approves exactly this input and these limits.");
  };
  return (
    <Section id="sm-c" title={`${conn.name} · collection`} aside={<Button onClick={onClose}>Close</Button>}>
      <div className="grid" data-testid="source-connection">
        <dl className="kv stack"><dt>Status</dt><dd>{conn.lifecycle ? <SourceLifecycleBadge lc={conn.lifecycle} /> : <SummaryBadge value={conn.summary} />}</dd><dt>Data provenance</dt><dd><ProvenanceBadge2 value={conn.provenance} /></dd></dl>
        {conn.lifecycle && <SourceLifecyclePanel lc={conn.lifecycle} busy={act.isPending} onRequestApproval={web ? undefined : (dates) => go("licence-request", dates ? { dates } : {}, "Licence approval requested. An administrator must decide it before this connection can be turned on.")} />}
        <Explain className="xs muted">Credentials, configuration, connection test and enable/disable are managed in &ldquo;My connections&rdquo; below. This panel is about collection, approvals, runs and cost.</Explain>
        {msg && <p role="status" className="small" data-testid="news-done"><b>{msg}</b></p>}
        {act.isError && <ErrorLine e={act.error} />}
        <h3 className="small">Approvals</h3>
        <DataRegion state={deriveState({ loading: appr.isLoading, error: appr.error, hasData: !!appr.data, empty: !!appr.data && appr.data.approvals.length === 0, privateRoute: true })} what="approvals" emptyHint="No approval requested yet." onRetry={() => void appr.refetch()}>
          {appr.data && <DataTable wide caption="Approvals" rows={appr.data.approvals} rowKey={(a) => a.id} columns={[
            { key: "k", header: "For", render: (a) => (a.kind === "LICENCE" ? "Licence" : "Actor") }, { key: "s", header: "Subject", wrap: true, render: (a) => <span className="xs">{a.subject}</span> },
            { key: "l", header: "Limits", hideOnMobile: true, render: (a) => (a.kind === "ACTOR" ? <span className="xs">{a.maxItems} items · cap {usd(a.maxCostUsd)} · {a.timeoutSecs}s</span> : "") },
            { key: "t", header: "Status", render: (a) => <span className={`badge ${a.status === "APPROVED" ? "b-ok" : a.status === "PENDING" ? "b-neutral" : "b-na"}`}>{label(a.status)}</span> },
            { key: "x", header: "", render: (a) => (a.status === "APPROVED" ? <Button disabled={act.isPending} onClick={() => go(`approvals/${a.id}/revoke`, {}, "Approval revoked. Collection under it has stopped.")} aria-label={`Revoke approval ${a.subject}`}>Revoke</Button> : "") },
          ]} />}
        </DataRegion>
        {web && <p className="small" data-testid="news-web-terms">A website&apos;s terms are reviewed in Web intelligence, where you name the terms page and see who approved it. <a href="#web">Open Web intelligence</a></p>}
        {!apify && !web && !(conn.lifecycle && (conn.lifecycle.next === "REQUEST_APPROVAL" || conn.lifecycle.next === "REQUEST_APPROVAL_WITH_TIME_ZONE" || conn.lifecycle.stages.approval === "NOT_AVAILABLE")) && <div><Button disabled={act.isPending} onClick={() => go("licence-request", {}, "Licence approval requested. An administrator must decide it before this connection can be enabled.")}>Request licence approval</Button></div>}
        {apify && <ActorDiscovery connectionId={conn.id} onUse={(ref) => { setActor((a) => ({ ...a, actorId: ref })); setMsg(`${ref} copied into the approval request below. Nothing has run and nothing is approved.`); }} />}
        {apify && (
          <form className="grid" onSubmit={submitActor} data-testid="actor-request-form">
            <h3 className="small">Request approval of an actor</h3>
            <p className="xs muted">Only actors an administrator approves can run, with exactly this input and these limits. TWINS never runs user-supplied code and never retries a paid run.</p>
            <Field id="ac-id" label="Actor (username~actor-name)" value={actor.actorId} maxLength={120} onChange={(e) => setActor({ ...actor, actorId: e.target.value })} />
            <div className="field"><label htmlFor="ac-in">Frozen input (JSON object)</label><textarea id="ac-in" className="input" rows={4} value={actor.input} maxLength={3500} onChange={(e) => setActor({ ...actor, input: e.target.value })} /></div>
            {parseErr && <p role="alert" className="small">{parseErr}</p>}
            <Field id="ac-t" label="Output field: title" value={actor.title} maxLength={60} onChange={(e) => setActor({ ...actor, title: e.target.value })} />
            <Field id="ac-u" label="Output field: url" value={actor.url} maxLength={60} onChange={(e) => setActor({ ...actor, url: e.target.value })} />
            <Field id="ac-p" label="Output field: publication time" value={actor.publishedAt} maxLength={60} hint="Required. A missing time is never invented." onChange={(e) => setActor({ ...actor, publishedAt: e.target.value })} />
            <Field id="ac-s" label="Output field: summary (optional)" value={actor.summary} maxLength={60} onChange={(e) => setActor({ ...actor, summary: e.target.value })} />
            <Field id="ac-mi" label="Max items (1-200)" value={actor.maxItems} maxLength={4} inputMode="numeric" onChange={(e) => setActor({ ...actor, maxItems: e.target.value })} />
            <Field id="ac-mc" label="Max cost per run (USD)" value={actor.maxCostUsd} maxLength={8} inputMode="decimal" hint="A hard cap sent to Apify with every run." onChange={(e) => setActor({ ...actor, maxCostUsd: e.target.value })} />
            <Field id="ac-to" label="Timeout (seconds, 10-600)" value={actor.timeoutSecs} maxLength={4} inputMode="numeric" onChange={(e) => setActor({ ...actor, timeoutSecs: e.target.value })} />
            <div><Button type="submit" disabled={act.isPending || actor.actorId.trim() === ""}>Request approval</Button></div>
          </form>
        )}
        {web && <p className="small" data-testid="source-web-link">Websites are crawled from <a href="#web">Web intelligence</a>: rules, previews, crawls and holds are there. Their runs and errors also appear below.</p>}
        {!web && <h3 className="small">Collect</h3>}
        {apify && <div className="field"><label htmlFor="ac-pick">Approved actor</label><select id="ac-pick" className="input" value={pick} onChange={(e) => setPick(e.target.value)}><option value="">Choose…</option>{approved.map((a) => <option key={a.id} value={a.subject}>{a.subject} (cap {usd(a.maxCostUsd)})</option>)}</select></div>}
        {!web && <div><Button variant="primary" disabled={act.isPending || (apify && pick === "")} onClick={() => go("collect", { idempotencyKey: key.current, ...(apify ? { apifyActor: pick } : {}) }, "")}>Collect now</Button></div>}
        <h3 className="small">Collection runs</h3>
        <DataRegion state={deriveState({ loading: runs.isLoading, error: runs.error, hasData: !!runs.data, empty: !!runs.data && runs.data.runs.length === 0, privateRoute: true })} what="runs" emptyHint="No collection runs yet." onRetry={() => void runs.refetch()}>
          {runs.data && <DataTable wide caption="Collection runs" rows={runs.data.runs} rowKey={(r) => r.id} columns={[
            { key: "w", header: "Started", render: (r: NewsRunT) => <span className="xs">{formatIst(r.startedAt)}</span> }, { key: "s", header: "Status", render: (r) => <span className={`badge ${RUN_CLS[r.status] ?? "b-neutral"}`}>{label(r.status)}</span> },
            { key: "n", header: "Items", render: (r) => <span className="xs">{r.fetched} fetched · {r.inserted} new · {r.duplicates} duplicate · {r.rejected} rejected</span> },
            { key: "p", header: "Provenance", hideOnMobile: true, render: (r) => <ProvenanceBadge2 value={r.provenance} /> },
            { key: "c", header: "Cost", hideOnMobile: true, render: (r) => (r.actorId ? <span className="xs">cap {usd(r.costCapUsd)} · provider-reported {usd(r.actualCostUsd)}</span> : <span className="xs muted">free</span>) },
            { key: "e", header: "Note", wrap: true, render: (r) => <span className="xs">{newsCode(r.errorCode)}</span> },
            { key: "x", header: "", render: (r) => (r.status === "RUNNING" && apify ? <Button disabled={act.isPending} onClick={() => go(`runs/${r.id}/refresh`, {}, "")} aria-label="Refresh run">Refresh</Button> : "") },
          ]} />}
        </DataRegion>
        <h3 className="small">Ingestion errors</h3>
        <DataRegion state={deriveState({ loading: errs.isLoading, error: errs.error, hasData: !!errs.data, empty: !!errs.data && errs.data.errors.length === 0, privateRoute: true })} what="errors" emptyHint="No ingestion errors." onRetry={() => void errs.refetch()}>
          {errs.data && <DataTable wide caption="Ingestion errors" rows={errs.data.errors} rowKey={(e) => `${e.runId}${e.at}${e.ref}${e.reason}`} columns={[{ key: "w", header: "When", render: (e) => <span className="xs">{formatIst(e.at)}</span> }, { key: "r", header: "Item", render: (e) => <span className="xs">{e.ref ?? "run"}</span> }, { key: "x", header: "Reason", wrap: true, render: (e) => <span className="xs">{newsCode(e.reason)}</span> }]} />}
        </DataRegion>
      </div>
    </Section>
  );
}

export function SourceManager() {
  const src = useNewsSources(), create = useCreateIntegration();
  const [q, setQ] = useState(""), [cat, setCat] = useState(""), [sel, setSel] = useState<string | null>(null), [conn, setConn] = useState<string | null>(null), [wiz, setWiz] = useState<NewsSourceT | null>(null), [v, setV] = useState({ name: "", feed_url: "", frequency_minutes: "60", keywords: "", monthly_budget_usd: "5", daily_run_limit: "3" });
  const sources = useMemo(() => src.data?.sources ?? [], [src.data]), shown = useMemo(() => sources.filter((s) => (cat === "" || s.category === cat) && (q.trim() === "" || `${s.name} ${s.provider} ${s.coverage.topics.join(" ")}`.toLowerCase().includes(q.trim().toLowerCase()))), [sources, q, cat]);
  const detail = sources.find((s) => s.id === sel) ?? null, active = detail?.connections.find((c) => c.id === conn) ?? null, u = src.data?.usage;
  const connect = () => {
    if (!wiz) return; const feed = wiz.integrationProviderId === "news-feed";
    const config: Record<string, string | number | boolean> = feed ? { source: wiz.id, feed_url: v.feed_url.trim(), frequency_minutes: Number(v.frequency_minutes), ...(v.keywords.trim() ? { keywords: v.keywords.trim() } : {}) } : { label: v.name.trim(), monthly_budget_usd: Number(v.monthly_budget_usd), daily_run_limit: Number(v.daily_run_limit), ...(v.keywords.trim() ? { keywords: v.keywords.trim() } : {}) };
    create.mutate({ providerId: wiz.integrationProviderId as string, name: v.name.trim(), config }, { onSuccess: () => { setWiz(null); void src.refetch(); } });
  };
  return (
    <Section id="sm" title="News & research sources" aside={<LoadedAt updatedAt={src.dataUpdatedAt} />}>
      <div className="grid" data-testid="source-manager">
        <Banner tone="info" label="LICENCE">A source is never treated as usable because its website loads. UNKNOWN licence means NOT approved: an administrator must approve it for your connection before it can be enabled or collected. Nothing here bypasses paywalls, logins or robots rules, and news never triggers orders.</Banner>
        {u && <p className="small" data-testid="news-usage">This month (UTC): provider-reported spend <b>{usd(u.monthActualUsd)}</b> · reserved by caps of unreported runs <b>{usd(u.monthReservedUsd)}</b> · actor runs today <b>{u.runsToday}</b> · platform per-run cap {usd(u.platformRunCapUsd)}.</p>}
        {u && <p className="small" data-testid="news-platform-usage">Platform-wide this month (all users, aggregate only): provider-reported spend <b>{usd(u.platformActualUsd)}</b> · reserved by caps of runs whose cost is not reported <b>{usd(u.platformReservedUsd)}</b> · ceiling <b>{usd(u.platformMonthlyCeilingUsd)}</b>. A run that could pass the ceiling is refused before it starts.</p>}
        <div className="row">
          <Field id="sm-q" label="Search sources" value={q} maxLength={60} onChange={(e) => setQ(e.target.value)} />
          <div className="field"><label htmlFor="sm-cat">Category</label><select id="sm-cat" className="input" value={cat} onChange={(e) => setCat(e.target.value)}><option value="">All</option>{["OFFICIAL_REGULATOR", "OFFICIAL_ECONOMIC", "AGGREGATOR", "FEED", "NEWS_AGENCY", "COLLECTION_SERVICE", "WEBSITE"].map((c) => <option key={c} value={c}>{label(c)}</option>)}</select></div>
        </div>
        <DataRegion state={deriveState({ loading: src.isLoading, error: src.error, hasData: !!src.data, empty: shown.length === 0, privateRoute: true })} what="sources" emptyHint="No source matches." deniedNote="Sources are private to a trading account." onRetry={() => void src.refetch()}>
          <DataTable wide caption="Source catalogue" rows={shown} rowKey={(s) => s.id} columns={[
            { key: "n", header: "Source", wrap: true, render: (s) => <><b>{s.name}</b><span className="xs muted"> · {s.provider}</span></> }, { key: "c", header: "Category", hideOnMobile: true, render: (s) => label(s.category) },
            { key: "l", header: "Licence", wrap: true, render: (s) => <span className={`badge ${LICENCE[s.licence.status]?.cls ?? "b-na"}`}>{LICENCE[s.licence.status]?.text ?? s.licence.status}</span> },
            { key: "a", header: "Access (reviewed)", wrap: true, render: (s) => <span className={`badge ${s.access && ["AVAILABLE", "APPROVED", "APPROVED_WITH_LIMITS"].includes(s.access.status) ? "b-ok" : "b-warn"}`} data-testid={`access-${s.id}`}>{s.access ? s.access.status.replaceAll("_", " ").toLowerCase() : "not evaluated"}</span> },
            { key: "a", header: "Access", hideOnMobile: true, render: (s) => (s.collectable ? "Collectable" : "Not collectable here") }, { key: "k", header: "Connections", render: (s) => s.connections.length },
            { key: "x", header: "", render: (s) => <Button onClick={() => { setSel(s.id); setConn(null); }} aria-label={`Details of ${s.name}`}>Details</Button> },
          ]} />
        </DataRegion>
        {detail && (
          <section aria-label={`${detail.name} details`} data-testid="source-detail" className="grid">
            <h3 className="small">{detail.name}</h3>
            <dl className="kv stack">
              <dt>Licence</dt><dd><span className={`badge ${LICENCE[detail.licence.status]?.cls ?? "b-na"}`}>{LICENCE[detail.licence.status]?.text}</span> <span className="xs muted">{detail.licence.note}</span></dd>
              {detail.access && <><dt>Access (reviewed{detail.access.checkedAt ? ` ${detail.access.checkedAt}` : ""})</dt><dd><b>{detail.access.status.replaceAll("_", " ").toLowerCase()}</b> <span className="xs muted">{detail.access.note}</span></dd></>}
              <dt>Access method</dt><dd>{detail.accessMethod}</dd><dt>Authentication</dt><dd>{label(detail.auth)}</dd><dt>Permitted use</dt><dd>{detail.permittedUse}</dd><dt>Restrictions</dt><dd>{detail.restrictions}</dd>
              <dt>Rate limit</dt><dd>{detail.rateLimit}</dd><dt>Frequency</dt><dd>At most every {detail.minFrequencyMinutes} minutes (default {detail.defaultFrequencyMinutes})</dd>
              <dt>Coverage</dt><dd>{detail.coverage.regions.join(", ") || "any"} · {detail.coverage.topics.join(", ") || "any topic"} · {detail.coverage.instruments}</dd>
              <dt>Provenance</dt><dd>LIVE only when real items are collected; otherwise UNAVAILABLE.</dd><dt>Cost</dt><dd>{detail.paid ? "Paid: administrator approval, a per-run cap and a monthly budget apply." : "No charge from TWINS; the publisher's terms apply."}</dd>
              {detail.docUrl && <><dt>Reference</dt><dd><a href={detail.docUrl} target="_blank" rel="noreferrer noopener">{detail.docUrl}</a></dd></>}
            </dl>
            {detail.collector === "CRAWLEE" ? <p className="small" data-testid="source-web-add">Add websites in <a href="#web">Web intelligence</a>.</p> : detail.collectable ? <div><Button variant="primary" onClick={() => { create.reset(); setV({ ...v, name: "" }); setWiz(detail); }} aria-label={`Connect ${detail.name}`}>Connect</Button></div> : <Banner tone="info" label="NOT COLLECTABLE">TWINS has no verified, permitted collection method for this source, so it cannot be connected here.</Banner>}
            {detail.connections.length > 0 && <DataTable caption="Your connections to this source" rows={detail.connections} rowKey={(c) => c.id} columns={[{ key: "n", header: "Connection", render: (c) => <b>{c.name}</b> }, { key: "s", header: "Status", render: (c) => (c.lifecycle ? <SourceLifecycleBadge lc={c.lifecycle} /> : <SummaryBadge value={c.summary} />) }, { key: "p", header: "Provenance", render: (c) => <ProvenanceBadge2 value={c.provenance} /> }, { key: "x", header: "", render: (c) => <Button onClick={() => setConn(c.id)} aria-label={`Open ${c.name}`}>Open</Button> }]} />}
          </section>
        )}
        {detail && active && <Connection key={active.id} src={detail} conn={active} onClose={() => setConn(null)} />}
      </div>
      <Dialog open={wiz !== null} onClose={() => { if (!create.isPending) setWiz(null); }} title={wiz ? `Connect ${wiz.name}` : ""} actions={wiz ? <Button variant="primary" disabled={create.isPending || v.name.trim() === ""} aria-busy={create.isPending} onClick={connect}>Create connection</Button> : undefined}>
        {wiz && <>
          <p>{wiz.integrationProviderId === "apify" ? "Step 1: name it and set your limits. Then store your Apify token and test it in My connections; nothing runs until an administrator approves an actor." : "Step 1: name it and give the feed. Then test it in My connections. It cannot be enabled until an administrator approves its licence."}</p>
          <Field id="smw-name" label="Connection name (required)" value={v.name} maxLength={80} onChange={(e) => setV({ ...v, name: e.target.value })} />
          {wiz.integrationProviderId === "news-feed" ? <>
            <Field id="smw-url" label="Feed URL (https)" value={v.feed_url} maxLength={300} hint={wiz.allowedHosts.length ? `Must be on: ${wiz.allowedHosts.join(", ")}` : "A public https RSS or Atom feed."} onChange={(e) => setV({ ...v, feed_url: e.target.value })} />
            <Field id="smw-freq" label={`Frequency (minutes, at least ${wiz.minFrequencyMinutes})`} value={v.frequency_minutes} maxLength={5} inputMode="numeric" onChange={(e) => setV({ ...v, frequency_minutes: e.target.value })} />
          </> : <>
            <Field id="smw-bud" label="Monthly budget (USD)" value={v.monthly_budget_usd} maxLength={8} inputMode="decimal" hint="0 blocks every run." onChange={(e) => setV({ ...v, monthly_budget_usd: e.target.value })} />
            <Field id="smw-day" label="Runs per day" value={v.daily_run_limit} maxLength={3} inputMode="numeric" onChange={(e) => setV({ ...v, daily_run_limit: e.target.value })} />
          </>}
          <Field id="smw-kw" label="Relevance keywords: topics, entities, instruments (comma-separated, optional)" value={v.keywords} maxLength={200} onChange={(e) => setV({ ...v, keywords: e.target.value })} />
          {create.isError && <ErrorLine e={create.error} />}
        </>}
      </Dialog>
    </Section>
  );
}
