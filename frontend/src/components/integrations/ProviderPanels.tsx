"use client";
import { useRef, useState } from "react";
import { newIdempotencyKey } from "@/api/approvalHooks";
import { useIntegrationAction } from "@/api/integrationHooks";
import { newsCode } from "@/api/newsHooks";
import { panelError, useFredCollect, useFredErrors, useFredHistory, useFredRuns, useFredSearch, useFredSeries, useTelegramStatus, useTelegramWebhook } from "@/api/panelHooks";
import type { IntegrationInstanceT } from "@/api/integrationTypes";
import { deriveState } from "@/state/dataState";
import { formatIst } from "@/lib/format";
import { Banner, Button, Field } from "@/ui/primitives";
import { DataTable } from "@/ui/table";
import { DataRegion } from "@/ui/state";
import { Section, label } from "@/components/desk/parts";

const usd = (n: number | null): string => (n === null ? "not reported" : `$${n.toFixed(4)}`);
const FRESH_TEXT: Record<string, string> = { FRESH: "Fresh: the latest observation is within the normal lag for this series' frequency.", DELAYED: "Delayed: later than usual for this frequency.", STALE: "Stale: much older than this frequency allows. Do not treat it as current.", UNKNOWN: "Freshness unknown: the frequency or the date could not be judged." };
const HEALTH_TEXT: Record<string, string> = { NOT_RECEIVING: "Not receiving: no webhook is registered.", WAITING_FOR_FIRST_UPDATE: "Registered, waiting for the first message from an approved chat.", RECEIVING: "Receiving verified updates.", STALE: "Registered, but nothing arrived for more than 24 hours." };
const RUN_CLS: Record<string, string> = { SUCCEEDED: "b-ok", PARTIAL: "b-warn", FAILED: "b-warn", BLOCKED: "b-na", RUNNING: "b-neutral" };
function Err({ e }: { e: unknown }) { const x = panelError(e); return <Banner tone="info" label={x.title.toUpperCase()}>{x.detail}</Banner>; }

/** Telegram: webhook registration, status and intake health. The webhook URL and secret are never shown (the secret is generated and sealed on the server). Messages are untrusted evidence in the existing intake and never place orders. */
export function TelegramPanel({ inst }: { inst: IntegrationInstanceT }) {
  const [live, setLive] = useState(false), st = useTelegramStatus(inst.id, live), act = useTelegramWebhook(), [msg, setMsg] = useState<string | null>(null);
  const ready = inst.dimensions.auth === "AUTHENTICATED" && inst.dimensions.connectivity === "CONNECTED" && !inst.disconnected, d = st.data;
  const run = (action: "register" | "remove", ok: string) => { setMsg(null); act.mutate({ id: inst.id, action }, { onSuccess: () => setMsg(ok) }); };
  return (
    <Section id="tg-p" title={`${inst.name} · Telegram Bot API webhook (optional)`}>
      <div className="grid" data-testid="telegram-panel">
        <Banner tone="info" label="NOT CHANNEL CAPTURE">This is only the optional Bot API webhook, so &ldquo;Not registered&rdquo; or &ldquo;Not receiving&rdquo; here does not mean channel capture is down. TWINS reads the channels you follow with your own Telegram account; that capture&rsquo;s status is under Integrations &rarr; Advanced &rarr; Telegram channels (&ldquo;Capture client&rdquo;).</Banner>
        <Banner tone="info" label="INTAKE">Messages from the chats you approve enter TWINS&rsquo;s existing Telegram intake as untrusted evidence. They can never place an order or bypass approval and risk controls. Credentials: the bot token is write-only (see the panel above); the webhook secret is generated and sealed on the server and never shown.</Banner>
        {msg && <p role="status" className="small" data-testid="telegram-done"><b>{msg}</b></p>}
        {act.isError && <Err e={act.error} />}
        <DataRegion state={deriveState({ loading: st.isLoading, error: st.error, hasData: !!d, empty: false, privateRoute: true })} what="webhook status" onRetry={() => void st.refetch()}>
          {d && (
            <dl className="kv stack" data-testid="telegram-status">
              <dt>Webhook</dt><dd><span className={`badge ${d.webhook.state === "REGISTERED" ? "b-ok" : "b-na"}`}>{label(d.webhook.state)}</span> {d.webhook.registeredAt && <span className="xs muted">since {formatIst(d.webhook.registeredAt)}</span>}</dd>
              <dt>Public address</dt><dd>{d.webhook.baseConfigured ? <>configured ({d.webhook.host})</> : <span>not configured on this server: a webhook cannot be registered</span>}</dd>
              <dt>Intake health</dt><dd><span className={`badge ${d.intake.health === "RECEIVING" ? "b-ok" : d.intake.health === "STALE" ? "b-warn" : "b-na"}`}>{label(d.intake.health)}</span> <span className="xs muted">{HEALTH_TEXT[d.intake.health]}</span></dd>
              <dt>Messages</dt><dd data-testid="telegram-counts">{d.intake.acceptedCount} accepted · {d.intake.replayCount} replays · {d.intake.ignoredCount} ignored · {d.intake.rejectedCount} from chats not approved</dd>
              <dt>Last update</dt><dd>{d.intake.lastUpdateAt ? `${formatIst(d.intake.lastUpdateAt)} (${d.intake.lastUpdateAgeSeconds}s ago)` : <span className="muted">none yet</span>}</dd>
              <dt>Approved chats</dt><dd>{d.approvedChats}</dd>
              <dt>Telegram&rsquo;s view</dt><dd>{d.provider ? <span data-testid="telegram-provider">{d.provider.urlSet ? (d.provider.urlMatches ? "webhook points here" : "webhook points somewhere else") : "no webhook set"} · {d.provider.pendingUpdateCount} pending{d.provider.lastErrorMessage ? ` · last delivery error: ${d.provider.lastErrorMessage}` : ""}</span> : d.liveError ? <span>could not ask Telegram ({newsCode(d.liveError) || d.liveError.toLowerCase()})</span> : <span className="muted">not checked</span>}</dd>
            </dl>
          )}
        </DataRegion>
        <div className="row">
          <Button disabled={act.isPending || !ready} onClick={() => run("register", "Webhook registered with a new secret.")}>{d?.webhook.state === "REGISTERED" ? "Re-register webhook (new secret)" : "Register webhook"}</Button>
          <Button disabled={act.isPending || d?.webhook.state !== "REGISTERED"} onClick={() => run("remove", "Webhook removed. Nothing is received now.")}>Remove webhook</Button>
          <Button disabled={st.isFetching || !ready} onClick={() => { if (live) void st.refetch(); else setLive(true); }}>Check with Telegram</Button>
        </div>
        {!ready && <p className="xs muted">Run a successful connection test first: registration needs an authenticated bot.</p>}
      </div>
    </Section>
  );
}

/** FRED: tracked series, catalogue search, series detail with freshness, evidence history, collection, runs and errors. Missing values stay missing; no release date is shown because none is supplied. */
export function FredPanel({ inst }: { inst: IntegrationInstanceT }) {
  const [q, setQ] = useState(""), [text, setText] = useState(""), [pick, setPick] = useState<string | null>(null), [msg, setMsg] = useState<string | null>(null), key = useRef(newIdempotencyKey());
  const tracked = String(inst.config["series"] ?? "").split(",").map((s) => s.trim()).filter(Boolean), search = useFredSearch(inst.id, text), detail = useFredSeries(inst.id, pick), hist = useFredHistory(inst.id, pick), runs = useFredRuns(inst.id), errs = useFredErrors(inst.id), collect = useFredCollect(), cfg = useIntegrationAction();
  const canCollect = inst.dimensions.admin === "ENABLED" && !inst.disconnected;
  const setTracked = (next: string[]) => { setMsg(null); cfg.mutate({ id: inst.id, action: "config", body: { config: { ...inst.config, series: next.join(",") } } }, { onSuccess: () => setMsg("Tracked series updated. Re-run the connection test.") }); };
  return (
    <Section id="fred-p" title={`${inst.name} · FRED series and observations`}>
      <div className="grid" data-testid="fred-panel">
        <Banner tone="info" label="EVIDENCE">Observations are stored with their own reference date (never TWINS&rsquo;s clock). A value FRED does not give as a number stays missing and is never filled in. FRED supplies no release date on these calls, so none is shown or invented. Freshness is judged on the observation date.</Banner>
        {msg && <p role="status" className="small" data-testid="fred-done"><b>{msg}</b></p>}
        {(collect.isError || cfg.isError) && <Err e={collect.error ?? cfg.error} />}
        <p className="small">Tracked series: {tracked.length ? tracked.map((s) => <span key={s} className="badge b-neutral mr-1.5">{s}</span>) : "none"}</p>
        <form className="grid" onSubmit={(e) => { e.preventDefault(); setText(q); }}>
          <Field id="fred-q" label="Search the FRED catalogue" value={q} maxLength={100} hint="At least 2 characters, for example: 10-year treasury" onChange={(e) => setQ(e.target.value)} />
          <div><Button type="submit" disabled={q.trim().length < 2 || search.isFetching}>Search</Button></div>
        </form>
        {text.trim().length >= 2 && (
          <DataRegion state={deriveState({ loading: search.isLoading, error: search.error, hasData: !!search.data, empty: !!search.data && search.data.series.length === 0, privateRoute: true })} what="search results" emptyHint="No series match." onRetry={() => void search.refetch()}>
            {search.data && <DataTable wide caption="FRED search results" rows={search.data.series} rowKey={(s) => s.id} columns={[
              { key: "i", header: "Series", render: (s) => <b>{s.id}</b> }, { key: "t", header: "Title", wrap: true, render: (s) => <span className="xs">{s.title}</span> }, { key: "f", header: "Frequency", hideOnMobile: true, render: (s) => s.frequency }, { key: "u", header: "Units", hideOnMobile: true, wrap: true, render: (s) => <span className="xs">{s.units}</span> },
              { key: "x", header: "", render: (s) => <span className="row g6 nowrap"><Button onClick={() => setPick(s.id)} aria-label={`View ${s.id}`}>View</Button>{tracked.includes(s.id) ? <Button disabled={cfg.isPending || tracked.length <= 1} onClick={() => setTracked(tracked.filter((x) => x !== s.id))} aria-label={`Untrack ${s.id}`}>Untrack</Button> : <Button disabled={cfg.isPending || tracked.length >= 10} onClick={() => setTracked([...tracked, s.id])} aria-label={`Track ${s.id}`}>Track</Button>}</span> },
            ]} />}
          </DataRegion>
        )}
        {pick && (
          <div className="grid" data-testid="fred-series">
            <h3 className="small">{pick}</h3>
            <DataRegion state={deriveState({ loading: detail.isLoading, error: detail.error, hasData: !!detail.data, empty: false, privateRoute: true })} what="series detail" onRetry={() => void detail.refetch()}>
              {detail.data && <>
                <dl className="kv stack"><dt>Title</dt><dd>{detail.data.series.title}</dd><dt>Frequency · units</dt><dd>{detail.data.series.frequency} · {detail.data.series.units}</dd>
                  <dt>Freshness</dt><dd data-testid="fred-freshness"><span className={`badge ${detail.data.freshness.state === "FRESH" ? "b-ok" : detail.data.freshness.state === "UNKNOWN" ? "b-na" : "b-warn"}`}>{label(detail.data.freshness.state)}</span> <span className="xs muted">{FRESH_TEXT[detail.data.freshness.state]} Latest observation {detail.data.freshness.latestObservation ?? "none"}{detail.data.freshness.ageDays !== null ? `, ${detail.data.freshness.ageDays} days old` : ""}.</span></dd></dl>
                <DataTable wide caption="Latest observations (from FRED, now)" rows={detail.data.observations} rowKey={(o) => o.date} columns={[{ key: "d", header: "Observation date", render: (o) => o.date }, { key: "v", header: "Value", render: (o) => (o.missing ? <span className="badge b-na" title="FRED did not give a number for this date">MISSING</span> : o.value) }]} />
              </>}
            </DataRegion>
            <h3 className="small">Evidence held by TWINS</h3>
            <DataRegion state={deriveState({ loading: hist.isLoading, error: hist.error, hasData: !!hist.data, empty: !!hist.data && hist.data.observations.length === 0, privateRoute: true })} what="stored observations" emptyHint="Nothing stored yet for this series. Collect it first." onRetry={() => void hist.refetch()}>
              {hist.data && <><p className="xs muted" data-testid="fred-provenance">Provenance: {hist.data.provenance} · {hist.data.source}</p><DataTable wide caption="Stored observations" rows={hist.data.observations} rowKey={(o) => o.date} columns={[{ key: "d", header: "Observation date", render: (o) => o.date }, { key: "v", header: "Value", render: (o) => `${o.value}${o.unit ? ` ${o.unit}` : ""}` }, { key: "r", header: "Received", hideOnMobile: true, render: (o) => <span className="xs">{formatIst(o.receivedAt)}</span> }, { key: "q", header: "Quality", hideOnMobile: true, render: (o) => o.quality }]} /></>}
            </DataRegion>
          </div>
        )}
        <div className="row"><Button variant="primary" disabled={collect.isPending || !canCollect} onClick={() => { setMsg(null); collect.mutate({ id: inst.id, idempotencyKey: key.current }, { onSuccess: (r) => { setMsg(`Collection ${r.run.status.toLowerCase()}${r.created ? "" : " (existing run for this request)"}. ${newsCode(r.run.errorCode)}`); key.current = newIdempotencyKey(); } }); }}>Collect now</Button></div>
        {!canCollect && <p className="xs muted">Enable the connection (after a passing test) to collect.</p>}
        <h3 className="small">Collection runs and provider usage</h3>
        <DataRegion state={deriveState({ loading: runs.isLoading, error: runs.error, hasData: !!runs.data, empty: !!runs.data && runs.data.runs.length === 0, privateRoute: true })} what="runs" emptyHint="No collection runs yet." onRetry={() => void runs.refetch()}>
          {runs.data && <DataTable wide caption="FRED collection runs" rows={runs.data.runs} rowKey={(r) => r.id} columns={[{ key: "w", header: "Started", render: (r) => <span className="xs">{formatIst(r.startedAt)}</span> }, { key: "s", header: "Status", render: (r) => <span className={`badge ${RUN_CLS[r.status] ?? "b-neutral"}`}>{label(r.status)}</span> }, { key: "n", header: "Observations", render: (r) => <span className="xs">{r.fetched} fetched · {r.inserted} new · {r.duplicates} already held · {r.rejected} rejected</span> }, { key: "p", header: "Provenance", hideOnMobile: true, render: (r) => r.provenance }, { key: "c", header: "Cost", hideOnMobile: true, render: () => <span className="xs muted">free (rate-limited by FRED: {usd(null).replace("not reported", "no cost reported")})</span> }, { key: "e", header: "Note", wrap: true, render: (r) => <span className="xs">{newsCode(r.errorCode)}</span> }]} />}
        </DataRegion>
        <h3 className="small">Errors and rejected observations</h3>
        <DataRegion state={deriveState({ loading: errs.isLoading, error: errs.error, hasData: !!errs.data, empty: !!errs.data && errs.data.errors.length === 0, privateRoute: true })} what="errors" emptyHint="No errors." onRetry={() => void errs.refetch()}>
          {errs.data && <DataTable wide caption="FRED ingestion errors" rows={errs.data.errors} rowKey={(e) => `${e.runId}${e.at}${e.ref}${e.reason}`} columns={[{ key: "w", header: "When", render: (e) => <span className="xs">{formatIst(e.at)}</span> }, { key: "r", header: "Item", render: (e) => <span className="xs">{e.ref ?? "run"}</span> }, { key: "x", header: "Reason", wrap: true, render: (e) => <span className="xs">{FRED_REASON[e.reason] ?? e.reason}</span> }]} />}
        </DataRegion>
      </div>
    </Section>
  );
}
const FRED_REASON: Record<string, string> = { MISSING_VALUE: "FRED gave no number for this date (kept missing, never filled)", REVISION_CONFLICT: "FRED now reports a different value: the stored original was kept", SERIES_AUTH_FAILED: "FRED rejected the key", SERIES_RATE_LIMITED: "FRED rate-limited the request", OBSERVATIONS_BAD_RESPONSE: "FRED answered in a form TWINS does not trust" };
