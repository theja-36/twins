"use client";
import { useState } from "react";
import { newsError, useActorDetail, useActorStore, type ActorStoreT } from "@/api/newsHooks";
import { deriveState } from "@/state/dataState";
import { Banner, Button, Field } from "@/ui/primitives";
import { DataTable } from "@/ui/table";
import { DataRegion } from "@/ui/state";
import { label } from "@/components/desk/parts";

/**
 * APIFY ACTOR DISCOVERY (26 Nov 2026, admin/trader integration correction). Search the Apify Store and inspect one Actor through this connection's own token. NOTHING RUNS HERE: an Actor reaches
 * collection only through the approval request below (a frozen input and hard caps) and an administrator's decision. Every price is Apify's own figure; the site notes come from TWINS's own
 * permission register, and a site TWINS has not reviewed is never shown as allowed.
 */
type Actor = ActorStoreT["actors"][number];
const SEARCH = /^[A-Za-z0-9 _.,:-]{2,100}$/;
const VERDICT: Record<Actor["verdict"], { cls: string; text: string }> = {
  BLOCKED_BY_SOURCE_TERMS: { cls: "b-warn", text: "Blocked: a site it names prohibits automated collection or needs a licence" },
  NEEDS_TERMS_REVIEW: { cls: "b-neutral", text: "Needs a person to review the terms of the sites it names" },
  NEEDS_REVIEW: { cls: "b-neutral", text: "Needs a review (it names no site TWINS knows)" },
};
const PERMISSION_CLS = (p: string): string => (p === "PROHIBITED" || p === "LICENSED_CONTENT" ? "b-warn" : "b-neutral");
export const actorPrice = (a: Pick<Actor, "pricing">): string => {
  const p = a.pricing.events.find((e) => e.primary) ?? a.pricing.events[0], model = label(a.pricing.model ?? "not reported");
  if (!p) return model;
  return `${model}: ${p.priceUsd === null ? "price not reported" : `$${p.priceUsd}`} per ${p.title ?? p.key}${p.tiered ? " (tiered; the free-plan price is shown)" : ""}`;
};

function Detail({ connectionId, actor }: { connectionId: string; actor: Actor }) {
  const d = useActorDetail(connectionId, actor.id), v = d.data;
  return (
    <DataRegion state={deriveState({ loading: d.isLoading, error: d.error, hasData: !!v, empty: false })} what="Actor details" onRetry={() => void d.refetch()}>
      {v && (
        <div className="grid" data-testid="actor-detail">
          <h4 className="small">{actor.title ?? actor.name}</h4>
          <dl className="kv stack">
            <dt>Default limits (Apify)</dt><dd className="xs">timeout {v.defaultRunOptions.timeoutSecs ?? "not reported"} s · memory {v.defaultRunOptions.memoryMbytes ?? "not reported"} MB · max items {v.defaultRunOptions.maxItems ?? "none set"} · max charge {v.defaultRunOptions.maxTotalChargeUsd ?? "none set"} USD</dd>
            <dt>Every pricing event</dt><dd className="xs">{v.summary?.pricing.events.length ? v.summary.pricing.events.map((e) => `${e.title ?? e.key}: ${e.priceUsd === null ? "not reported" : `$${e.priceUsd}`}${e.oneTime ? " (once per run)" : ""}`).join(" · ") : "not reported"}</dd>
            <dt>Sites it names</dt><dd className="xs">{v.concerns.length ? v.concerns.map((c) => `${c.site}: ${label(c.permission)}. ${c.note}`).join(" ") : "none TWINS recognises; the Actor's own terms and every target site still need a review"}</dd>
          </dl>
          {v.input
            ? <DataTable caption={`Input of ${actor.title ?? actor.name}`} rows={v.input.fields} rowKey={(f) => f.name} columns={[
                { key: "n", header: "Input field", render: (f) => <span className="mono xs">{f.name}</span> },
                { key: "t", header: "Type", render: (f) => f.type ?? "not stated" },
                { key: "r", header: "Required", render: (f) => (f.required ? "yes" : "no") },
                { key: "d", header: "Meaning", hideOnMobile: true, render: (f) => <span className="xs">{f.description ?? f.title ?? ""}</span> },
              ]} />
            : <p className="xs muted">The Actor publishes no input schema.</p>}
          {v.input?.truncated && <p className="xs muted">Only the first 60 input fields are shown.</p>}
        </div>
      )}
    </DataRegion>
  );
}

export function ActorDiscovery({ connectionId, onUse }: { connectionId: string; onUse: (actorRef: string) => void }) {
  const [text, setText] = useState(""), [q, setQ] = useState(""), [open, setOpen] = useState<string | null>(null);
  const store = useActorStore(connectionId, q), list = store.data?.actors ?? [], valid = SEARCH.test(text.trim()), chosen = list.find((x) => x.id === open) ?? null;
  return (
    <div className="grid" data-testid="actor-discovery">
      <h3 className="small">Discover actors</h3>
      <div className="grid small" data-testid="actor-advice" role="note">
        <p className="m-0"><b>Which actor should I choose?</b> <b>None is needed for trading.</b> Signals, research, sizing and paper trading work without Apify, and every actor run is billed by Apify.</p>
        <p className="m-0">Use Apify only to collect news pages TWINS cannot read otherwise. Then choose Apify&rsquo;s own <b>Website Content Crawler</b> (<code>apify/website-content-crawler</code>), point it only at the news pages you have approved, and keep the monthly budget small (for example 5 USD). Avoid actors that log in to a site or scrape a site whose terms forbid it.</p>
        <div><Button type="button" onClick={() => { setText("website content crawler"); setOpen(null); setQ("website content crawler"); }}>Find Website Content Crawler</Button></div>
      </div>
      <p className="xs muted">Searches the Apify Store with this connection&rsquo;s token. Nothing runs and nothing is approved here: choosing an Actor only fills in the approval request below. Prices are Apify&rsquo;s own figures; the site notes are TWINS&rsquo;s permission register.</p>
      <form className="cluster" role="search" onSubmit={(e) => { e.preventDefault(); if (valid) { setOpen(null); setQ(text.trim()); } }}>
        <Field id="ad-q" label="Search the Apify Store" value={text} maxLength={100} hint="Letters, digits and spaces. For example: NSE announcements" error={text && !valid ? "Use 2 to 100 letters, digits, spaces or . , : - _" : null} onChange={(e) => setText(e.target.value)} />
        <div><Button type="submit" disabled={!valid || store.isFetching}>{store.isFetching ? "Searching…" : "Search"}</Button></div>
      </form>
      {store.isError && (() => { const x = newsError(store.error); return <Banner tone="warn" label="NOT SEARCHED"><span role="alert"><b>{x.title}.</b> {x.detail}</span></Banner>; })()}
      {q && !store.isError && (
        <DataRegion state={deriveState({ loading: store.isLoading, error: null, hasData: !!store.data, empty: list.length === 0 })} what="matching actors" emptyHint="No Actor in the Apify Store matched." onRetry={() => void store.refetch()}>
          <p className="xs muted" data-testid="actor-total">{list.length} shown{store.data?.total !== null && store.data?.total !== undefined ? ` of ${store.data.total} Apify reports` : ""}.</p>
          <DataTable wide caption="Actors found" rows={list} rowKey={(a) => a.id} columns={[
            { key: "n", header: "Actor", wrap: true, render: (a) => <><b>{a.title ?? a.name}</b><div className="xs muted mono">{a.username}~{a.name} · {a.id}</div>{a.description && <div className="xs">{a.description}</div>}</> },
            { key: "u", header: "Publisher and use", wrap: true, render: (a) => <span className="xs">{a.username}{a.isVerified ? " (verified)" : ""} · {a.stats.totalUsers ?? "?"} users · {a.stats.totalRuns ?? "?"} runs{a.stats.rating !== null ? ` · rated ${a.stats.rating}` : ""}</span> },
            { key: "p", header: "Pricing (Apify)", wrap: true, render: (a) => <span className="xs" data-testid="actor-price">{actorPrice(a)}</span> },
            { key: "c", header: "Sites and permission", wrap: true, render: (a) => (
              <div className="xs" data-testid="actor-concerns">
                {a.concerns.length ? a.concerns.map((c) => <div key={c.site}><span className={`badge ${PERMISSION_CLS(c.permission)}`}>{label(c.permission)}</span> {c.site}</div>) : <span className="muted">names no site TWINS knows</span>}
                <div><span className={`badge ${VERDICT[a.verdict].cls}`} data-testid="actor-verdict">{label(a.verdict)}</span> <span className="muted">{VERDICT[a.verdict].text}</span></div>
              </div>
            ) },
            { key: "a", header: "", render: (a) => (
              <div className="cluster">
                <Button onClick={() => setOpen(open === a.id ? null : a.id)} aria-expanded={open === a.id} aria-label={`Details of ${a.title ?? a.name}`}>{open === a.id ? "Hide" : "Details"}</Button>
                {a.approval
                  ? <span className="badge b-neutral" data-testid="actor-approval">{label(a.approval)}</span>
                  : <Button disabled={a.verdict === "BLOCKED_BY_SOURCE_TERMS"} onClick={() => onUse(`${a.username}~${a.name}`)} aria-label={`Use ${a.title ?? a.name} in an approval request`}>Use in a request</Button>}
              </div>
            ) },
          ]} />
          {chosen && <Detail connectionId={connectionId} actor={chosen} />}
          {(store.data?.dropped ?? 0) > 0 && <p className="xs muted">{store.data?.dropped} result(s) were left out because Apify sent them in an undocumented form.</p>}
        </DataRegion>
      )}
    </div>
  );
}
