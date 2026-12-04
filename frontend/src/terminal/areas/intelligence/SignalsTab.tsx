"use client";
/**
 * Intelligence · Signal intelligence (replaces classic src/components/quant/TelegramIntelligenceScreen.tsx). A user's own channel history, reconstructed and replayed. Same hooks and the same
 * request bodies as the classic screen (import, review, replay are copied field for field). Everything shown is what the backend returned; what cannot be scored is UNVERIFIABLE with its
 * reason, and a channel's own "target hit" is a claim, never a result. Research only: nothing here sizes, approves or places a trade.
 */
import { useState } from "react";
import { useQuantDatasets, useQuantRun } from "@/api/quantHooks";
import { useDataCentre, useImportSignalSet, useQueueReplay, useReviewSignal, useRunOutcomes, useRunSensitivity, useSignalReviews, useSignalSet, useSignalSets, useSignals } from "@/api/quantIntelHooks";
import type { QuantSpecT } from "@/api/quantTypes";
import type { SignalReviewQueueT, SignalSetT, SignalT } from "@/api/quantIntelTypes";
import { formatDecimal, formatIst } from "@/lib/format";
import { label } from "@/components/desk/parts";
import { WaError, whatsappToStructured } from "@/lib/whatsappExport";
import { Async, Badge, Button, Callout, ConfirmDialog, DataTable, EmptyState, Freshness, Grid, KeyValue, Metric, Metrics, Panel, SelectField, Tabs, TextField } from "@/ds/components";
import { Code, Done, Hash, Provenance, WriteError, at, fixed, pct } from "./shared";

const WA_TEXT: Record<WaError["code"], string> = { NO_MESSAGES: "No message was found in that file. Is it a WhatsApp chat export?", DATE_ORDER: "A date in the export does not fit the date order you chose. Choose the other order.", BAD_DATE: "The export contains a date or time that does not exist, so nothing was read.", TOO_MANY_MESSAGES: "The export has more messages than one import accepts (20,000)." };
const TIMEFRAME: Record<number, string> = { 60: "1 minute", 180: "3 minutes", 300: "5 minutes", 600: "10 minutes", 900: "15 minutes", 1800: "30 minutes", 3600: "1 hour", 86400: "1 day" };
const timeframe = (s: number): string => TIMEFRAME[s] ?? `${s} seconds`;
const stat = (s: SignalSetT, k: string): string => { const v = s.stats[k]; return typeof v === "number" ? String(v) : "0"; };
const FILTERS = [{ id: "all", title: "All messages", relation: undefined, state: undefined }, { id: "originals", title: "Original signals", relation: "ORIGINAL", state: undefined }, { id: "review", title: "Needs review", relation: undefined, state: "NEEDS_REVIEW" }, { id: "duplicates", title: "Duplicates", relation: undefined, state: "DUPLICATE" }, { id: "noise", title: "Not signals", relation: undefined, state: "NOT_A_SIGNAL" }] as const;
type FilterId = (typeof FILTERS)[number]["id"];

function parsed(m: SignalT): string {
  const r = m.record as Record<string, unknown>;
  if (r["kind"] === "ORIGINAL") {
    const entry = r["entry"] as { type?: string; price?: number; low?: number; high?: number } | null, targets = (r["targets"] as number[] | undefined) ?? [], missing = (r["missing"] as string[] | undefined) ?? [];
    const inst = [r["underlying"], r["strike"], r["optionType"], r["expiryDate"]].filter((x) => x !== null && x !== undefined).join(" ");
    const e = !entry ? "entry not stated" : entry.type === "market" ? "entry at market" : entry.type === "range" ? `entry ${entry.low} to ${entry.high}` : `entry ${entry.type} ${entry.price}`;
    return `${String(r["side"] ?? "?")} ${inst || "instrument not stated"} · ${e} · stop ${r["stopLoss"] ?? "not stated"} · targets ${targets.length ? targets.join(", ") : "not stated"}${missing.length ? ` · missing: ${missing.join(", ")}` : ""}`;
  }
  if (r["kind"] === "FOLLOW_UP") { const link = r["link"] as { rootRef?: string; method?: string } | null, value = JSON.stringify(r["value"] ?? {}); return `${value === "{}" ? "no value" : value} · ${link ? `linked to ${link.rootRef} (${link.method === "REPLY" ? "a reply" : "the only open signal"})` : `not linked: ${label(String(r["note"] ?? "unknown")).toLowerCase()}`}`; }
  return label(String(r["note"] ?? "")).toLowerCase();
}

/** Reads a chosen file as text (and JSON when asked); an unreadable file or invalid JSON is reported and nothing is sent. Same rules as the classic useFileText. */
function useFileText() {
  const [error, setError] = useState<string | null>(null);
  return { error, read: async (file: File | undefined, o: { json: boolean; maxBytes: number }): Promise<{ text: string; json: unknown } | null> => {
    setError(null); if (!file) return null;
    if (file.size > o.maxBytes) { setError(`That file is larger than this import accepts (${(o.maxBytes / 1_000_000).toFixed(0)} MB).`); return null; }
    let text: string; try { text = await file.text(); } catch { setError("That file could not be read."); return null; }
    if (!o.json) return { text, json: null };
    try { return { text, json: JSON.parse(text) as unknown }; } catch { setError("That file is not valid JSON."); return null; }
  } };
}

export function SignalsTab() {
  const sets = useSignalSets(), [sel, setSel] = useState<string | null>(null), list = sets.data?.sets ?? [], chosen = list.find((s) => s.id === sel) ?? null, u = sets.data;
  return (
    <>
      <Callout tone="warn">Research only. A replay shows what would have happened to the signals as written, on the data supplied. It is not a forecast and not advice. A channel&apos;s own &quot;target hit&quot; messages are recorded as claims and never used as results.</Callout>
      {u && <Metrics label="Your usage">
        <Metric label="Histories" source="Signal sets usage (server)" value={String(u.usage.sets)} sub={`of ${u.limits["maxSignalSets"] ?? "no limit stated"}`} />
        <Metric label="Messages" source="Signal sets usage (server)" value={String(u.usage.messages)} sub={`of ${u.limits["maxSignalMessages"] ?? "no limit stated"}`} />
        <Metric label="Reconstruction" source="Server version" value={u.versions["reconstruction"] ?? null} missingReason="Not reported" />
        <Metric label="Replay" source="Server version" value={u.versions["replay"] ?? null} missingReason="Not reported" />
      </Metrics>}
      <Grid main>
        <Panel title="Your signal histories" meta={<Freshness at={at(sets.dataUpdatedAt)} staleAfterSec={600} />} flush>
          <Async q={sets} isEmpty={(d) => d.sets.length === 0} empty={<EmptyState title="No history yet">Import one. Until then there is nothing to analyse: no signal is invented.</EmptyState>}>{(d) => (
            <DataTable caption="Signal histories" rows={d.sets} rowKey={(s) => s.id} onOpen={(s) => setSel(sel === s.id ? null : s.id)} selected={sel} columns={[
              { key: "n", header: "History", render: (s) => <><div className="ds-strong">{s.name}</div><div className="ds-muted ds-xsmall">{s.sourceLabel}</div></>, sort: (s) => s.name },
              { key: "p", header: "Content", render: (s) => <Provenance value={s.provenance} /> },
              { key: "m", header: "Messages", num: true, render: (s) => s.messageCount, sort: (s) => s.messageCount },
              { key: "o", header: "Original signals", num: true, render: (s) => stat(s, "originals") },
              { key: "d", header: "Duplicates", num: true, render: (s) => stat(s, "duplicates") },
              { key: "u", header: "Updates not linked", num: true, render: (s) => stat(s, "unlinkedFollowUps") },
              { key: "c", header: "Imported", render: (s) => <span className="ds-small">{formatIst(s.createdAt)}</span>, sort: (s) => s.createdAt },
            ]} />
          )}</Async>
        </Panel>
        <Panel title="Import a history you own"><ImportForm /></Panel>
      </Grid>
      {chosen ? <SetDetail key={chosen.id} set={chosen} onClose={() => setSel(null)} /> : list.length > 0 ? <Callout>Open a history to see its reconstruction, review what is unclear, and replay it against market data.</Callout> : null}
    </>
  );
}

function ImportForm() {
  const imp = useImportSignalSet(), file = useFileText();
  const [f, setF] = useState({ name: "", sourceLabel: "", sourceKind: "TELEGRAM_EXPORT", provenance: "REAL", defaultMarket: "NSE", permissionNote: "", waOrder: "DAY_FIRST", waZone: "IST" }), [content, setContent] = useState<{ name: string; json: unknown; note?: string } | null>(null);
  const [msg, setMsg] = useState<string | null>(null), [waError, setWaError] = useState<string | null>(null), [waRaw, setWaRaw] = useState<{ name: string; text: string } | null>(null), [confirm, setConfirm] = useState(false);
  const wa = f.sourceKind === "WHATSAPP_TEXT";
  /** A WhatsApp export is converted HERE (sender names and numbers dropped) and sent as a structured history; the server never sees the raw export. */
  const readWa = (name: string, text: string, order: string, zone: string): void => {
    setWaError(null);
    try { const r = whatsappToStructured(text, { dayFirst: order === "DAY_FIRST", zone: zone === "UTC" ? "UTC" : "IST" }); setContent({ name, json: { format: r.format, messages: r.messages }, note: `${r.messages.length} messages read; ${r.skipped.media} media, ${r.skipped.deleted} deleted and ${r.skipped.system} system lines skipped; ${r.edited} marked edited (edit times are not in the export). Sender names were removed.` }); }
    catch (e) { setContent(null); setWaError(e instanceof WaError ? WA_TEXT[e.code] : "That export could not be read."); }
  };
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF((x) => ({ ...x, [k]: e.target.value }));
  const ready = f.name.trim() !== "" && f.sourceLabel.trim() !== "" && f.permissionNote.trim().length >= 10 && content !== null;
  const send = () => {
    if (!ready || !content) return; setMsg(null);
    imp.mutate({ set: { name: f.name.trim(), sourceLabel: f.sourceLabel.trim(), sourceKind: wa ? "STRUCTURED" : f.sourceKind, provenance: f.provenance, defaultMarket: f.defaultMarket === "" ? null : f.defaultMarket, permissionNote: f.permissionNote.trim(), content: content.json } },
      { onSuccess: (r) => { setMsg(r.created ? `Imported "${r.set.name}": ${r.set.messageCount} messages, ${stat(r.set, "originals")} original signals.` : `"${r.set.name}" is already stored with identical content.`); setContent(null); }, onSettled: () => setConfirm(false) });
  };
  return (
    <form className="intelligence-form" aria-label="Import a history" onSubmit={(e) => { e.preventDefault(); if (ready) setConfirm(true); }}>
      <p className="ds-muted ds-xsmall">Use Telegram Desktop: open the channel, Export chat history, format JSON, without media. Only message ids, times, reply links and text are sent: sender names and ids in the file are dropped before upload. A history is stored once and never edited.</p>
      <fieldset className="intelligence-fieldset"><legend className="ds-label">1 · The file</legend>
        <SelectField id="ti-kind" label="File type" value={f.sourceKind} onChange={set("sourceKind")} options={[{ value: "TELEGRAM_EXPORT", label: "Telegram Desktop export (result.json)" }, { value: "STRUCTURED", label: "Structured file (twins-signals-v1)" }, { value: "WHATSAPP_TEXT", label: "WhatsApp chat export (.txt, without media)" }]} />
        {wa && <>
          <SelectField id="ti-wa-order" label="Date order in the export" value={f.waOrder} onChange={(e) => { set("waOrder")(e); if (waRaw) readWa(waRaw.name, waRaw.text, e.target.value, f.waZone); }} options={[{ value: "DAY_FIRST", label: "Day first (19/11/2026)" }, { value: "MONTH_FIRST", label: "Month first (11/19/2026)" }]} />
          <SelectField id="ti-wa-zone" label="Time zone of the phone that exported it" value={f.waZone} onChange={(e) => { set("waZone")(e); if (waRaw) readWa(waRaw.name, waRaw.text, f.waOrder, e.target.value); }} options={[{ value: "IST", label: "India (IST)" }, { value: "UTC", label: "UTC" }]} />
          <p className="ds-muted ds-xsmall">WhatsApp has no official way to read a group or channel. On your phone: open the chat, More, Export chat, Without media. The file is converted in this browser: sender names and numbers are removed before anything is sent.</p>
        </>}
        <div className="ds-field"><label className="ds-label" htmlFor="ti-file">{wa ? "History file (text)" : "History file (JSON)"}</label>
          <input id="ti-file" className="ds-input intelligence-file" type="file" accept={wa ? "text/plain,.txt" : "application/json,.json"} disabled={imp.isPending} onChange={(e) => { const picked = e.target.files?.[0];
            void file.read(picked, { json: !wa, maxBytes: 11_000_000 }).then((r) => { if (!r || !picked) { setContent(null); return; } if (wa) { setWaRaw({ name: picked.name, text: r.text }); readWa(picked.name, r.text, f.waOrder, f.waZone); } else setContent({ name: picked.name, json: r.json }); }); }} />
          {content && <span className="ds-hint" data-testid="ti-file-ready">Ready: {content.name}{content.note ? ` · ${content.note}` : ""}</span>}
        </div>
        {waError && <Callout tone="warn"><span role="alert">{waError}</span></Callout>}
      </fieldset>
      <fieldset className="intelligence-fieldset"><legend className="ds-label">2 · What it is</legend>
        <TextField id="ti-name" label="Name for this history" value={f.name} maxLength={80} onChange={set("name")} />
        <TextField id="ti-label" label="Channel or source it came from" value={f.sourceLabel} maxLength={120} onChange={set("sourceLabel")} />
        <SelectField id="ti-prov" label="What the messages are" value={f.provenance} onChange={set("provenance")} options={[{ value: "REAL", label: "Real messages from the channel" }, { value: "FIXTURE", label: "Fixture (test content, not a real channel)" }, { value: "SIMULATED", label: "Simulated" }]} />
        <SelectField id="ti-market" label="Exchange to assume when a message names none" value={f.defaultMarket} onChange={set("defaultMarket")} options={[{ value: "NSE", label: "NSE" }, { value: "BSE", label: "BSE" }, { value: "", label: "Assume none (such signals stay incomplete)" }]} />
      </fieldset>
      <fieldset className="intelligence-fieldset"><legend className="ds-label">3 · Your right to use it</legend>
        <div className="ds-field"><label className="ds-label" htmlFor="ti-note">Your right to use this history (required)</label>
          <textarea id="ti-note" className="ds-textarea" rows={2} maxLength={400} value={f.permissionNote} onChange={set("permissionNote")} aria-describedby="ti-note-hint" />
          <span className="ds-hint" id="ti-note-hint">For example: my own channel, or a channel whose owner allowed me to analyse its history. It is stored with the history. Your history is never used for another user.</span></div>
      </fieldset>
      <div><Button type="submit" variant="primary" disabled={!ready || imp.isPending}>Import and reconstruct</Button></div>
      {imp.isPending && <p role="status" className="ds-small">Reconstructing the history…</p>}
      {msg && <Done testId="ti-done">{msg}</Done>}
      {file.error && <Callout tone="warn"><span role="alert">{file.error}</span></Callout>}
      {imp.isError && <WriteError e={imp.error} />}
      <ConfirmDialog open={confirm} title="Import this history?" confirmLabel="Import and reconstruct" busy={imp.isPending} onConfirm={send} onClose={() => setConfirm(false)}
        body={<>&quot;{f.name.trim()}&quot; from {f.sourceLabel.trim()} ({label(f.provenance).toLowerCase()}) is stored once and never edited, with your statement of your right to use it.</>} />
    </form>
  );
}

/** A count from the reconstruction's own statistics; null when the server sent no such breakdown, so no count is shown rather than a 0. */
const tally = (set: SignalSetT, group: "states" | "relations", key: string): number | null => { const g = set.stats[group]; if (!g || typeof g !== "object") return null; const v = (g as Record<string, unknown>)[key]; return typeof v === "number" ? v : 0; };
type Section = "reconstruction" | "messages" | "review" | "replay" | "results";
function SetDetail({ set, onClose }: { set: SignalSetT; onClose: () => void }) {
  const d = useSignalSet(set.id), rv = useSignalReviews(set.id), [section, setSection] = useState<Section>("reconstruction");
  const runs = d.data?.runs ?? [], done = runs.filter((r) => r.status === "COMPLETED").length, awaiting = rv.data?.awaiting;
  const status = done > 0 ? <Badge tone="ok">Replayed</Badge> : awaiting !== undefined && awaiting > 0 ? <Badge tone="warn">{awaiting} to review</Badge> : <Badge tone="off">Not replayed yet</Badge>;
  return (
    <Panel title={`History · ${set.name}`} meta={<span className="ds-status">{status}<Provenance value={set.provenance} /><span className="ds-muted ds-small">{set.sourceLabel} · imported {formatIst(set.createdAt)}</span></span>}
      actions={<Button size="sm" variant="ghost" onClick={onClose} aria-label={`Close ${set.name}`}>Close</Button>}>
      <div data-testid="set-detail" className="intelligence-stack">
        <ol className="intelligence-steps" aria-label="Where this history stands">
          <li data-state="done"><strong>Reconstructed</strong> · {stat(set, "originals")} original signals</li>
          <li data-state={awaiting === undefined ? "todo" : awaiting > 0 ? "current" : "done"}><strong>Unclear messages reviewed</strong> · {awaiting === undefined ? "loading" : awaiting > 0 ? `${awaiting} waiting for you` : "nothing waiting"}</li>
          <li data-state={runs.length > 0 ? "done" : awaiting === 0 ? "current" : "todo"}><strong>Replayed against data</strong> · {runs.length > 0 ? `${runs.length} replay${runs.length === 1 ? "" : "s"}` : "none yet"}</li>
          <li data-state={done > 0 ? "done" : "todo"}><strong>Results</strong> · {done > 0 ? `${done} completed` : "none yet"}</li>
        </ol>
        <Tabs label="History sections" value={section} onChange={setSection} tabs={[{ id: "reconstruction", label: "Reconstruction" }, { id: "messages", label: "Messages", count: set.messageCount }, { id: "review", label: "Review", count: awaiting ?? null }, { id: "replay", label: "Replay" }, { id: "results", label: "Results", count: runs.length }]} />
        {section === "reconstruction" && <>
          <Metrics label="Signal lifecycle in this history">
            <Metric label="Messages" source="Reconstruction statistics (server)" value={String(set.messageCount)} sub="captured" />
            <Metric label="Original signals" source="Reconstruction statistics (server)" value={stat(set, "originals")} sub="reconstructed" />
            <Metric label="Duplicates set aside" source="Reconstruction statistics (server)" value={stat(set, "duplicates")} />
            <Metric label="Updates linked" source="Reconstruction statistics (server)" value={stat(set, "linkedFollowUps")} sub="to an original" />
            <Metric label="Updates not linked" source="Reconstruction statistics (server)" value={stat(set, "unlinkedFollowUps")} sub="kept, not scored" />
            <Metric label="Edited after posting" source="Reconstruction statistics (server)" value={stat(set, "editedLate")} />
          </Metrics>
          <KeyValue rows={[
            ["Source", <>{set.sourceLabel} · {set.sourceKind === "TELEGRAM_EXPORT" ? "Telegram Desktop export" : "structured file"}</>], ["Right to use", <span key="r" className="ds-small">{set.permissionNote}</span>],
            ["Mean confidence of originals", typeof set.stats["meanOriginalConfidence"] === "number" ? fixed(set.stats["meanOriginalConfidence"]) : "no original signal"], ["Reconstruction", <span key="a" className="ds-small">{set.algorithmVersion} · content <Hash value={set.contentSha256} /></span>],
          ]} />
        </>}
        {section === "messages" && <Messages set={set} />}
        {section === "review" && <ReviewQueue set={set} />}
        {section === "replay" && <ReplayForm set={set} />}
        {section === "results" && <Results set={set} runs={runs} loading={d.isLoading} />}
      </div>
    </Panel>
  );
}

function Messages({ set }: { set: SignalSetT }) {
  const [filter, setFilter] = useState<FilterId>("originals"), fl = FILTERS.find((x) => x.id === filter) ?? FILTERS[0], sig = useSignals(set.id, { relation: fl.relation, state: fl.state });
  const counts: Record<FilterId, number | null> = { all: set.messageCount, originals: tally(set, "relations", "ORIGINAL"), review: tally(set, "states", "NEEDS_REVIEW"), duplicates: tally(set, "states", "DUPLICATE"), noise: tally(set, "states", "NOT_A_SIGNAL") };
  return (
    <>
      <Tabs label="Message filter sections" value={filter} onChange={setFilter} tabs={FILTERS.map((x) => ({ id: x.id, label: x.title, count: counts[x.id] }))} />
      <Async q={sig} isEmpty={(d) => d.signals.length === 0} empty={<EmptyState title="No message matches this filter" />}>{(d) => (
        <>
          <DataTable caption="Reconstructed messages" rows={d.signals} rowKey={(m) => m.id} columns={[
            { key: "t", header: "Posted", render: (m) => <span className="ds-small">{formatIst(m.messageAt)}{m.editedAt ? " (edited)" : ""}</span>, sort: (m) => m.messageAt },
            { key: "r", header: "Message", render: (m) => m.sourceRef },
            { key: "k", header: "Read as", render: (m) => label(m.relation) },
            { key: "s", header: "State", render: (m) => <Code value={m.state} /> },
            { key: "c", header: "Confidence", num: true, render: (m) => fixed(m.confidence), sort: (m) => m.confidence },
            { key: "p", header: "Reconstruction", render: (m) => <span className="ds-small">{parsed(m)}</span> },
            { key: "x", header: "Source text (preserved)", render: (m) => <span className="ds-small" title={m.rawText}>{m.rawText.length > 140 ? `${m.rawText.slice(0, 140)}…` : m.rawText}</span> },
          ]} />
          {d.nextAfter !== null && <p className="ds-muted ds-small">Showing the first 200 messages of this filter.</p>}
        </>
      )}</Async>
    </>
  );
}

/** WS-6: reconstruction never guesses, so an unclear message waits here for a person. A review is a separate row with a reason; the message never changes. */
function ReviewQueue({ set }: { set: SignalSetT }) {
  const q = useSignalReviews(set.id);
  return (
    <div className="intelligence-stack" data-testid="review-queue">
      <p className="ds-muted ds-small">Linking a message is your reading of it: replays label hand-linked updates and count them separately. The original message is never changed.</p>
      <Async q={q} isEmpty={(d) => d.items.length === 0} empty={<EmptyState title="Nothing in this history needs a review" />}>{(d) => (
        <>
          <p className="ds-small">Messages waiting for your review: <span className="ds-num">{d.awaiting}</span></p>
          <ul className="intelligence-plain intelligence-stack">{d.items.map((i) => <ReviewItem key={`${i.sourceRef}:${i.review?.id ?? "open"}`} setId={set.id} item={i} />)}</ul>
          {d.resolved > 0 && <p className="ds-muted ds-small">{d.resolved} reviewed. A replay uses only the reviews recorded before it was queued.</p>}
        </>
      )}</Async>
    </div>
  );
}
function ReviewItem({ setId, item }: { setId: string; item: SignalReviewQueueT["items"][number] }) {
  const save = useReviewSignal(setId), [open, setOpen] = useState(item.review === null), [target, setTarget] = useState(item.candidates[0] ?? ""), [reason, setReason] = useState("");
  const k = `rv-${item.seq}`, canLink = item.kind === "FOLLOW_UP", ok = reason.trim().length >= 10 && !save.isPending;
  const send = (resolution: "LINK_TO_SIGNAL" | "NOT_A_SIGNAL"): void => save.mutate({ sourceRef: item.sourceRef, resolution, linkToRef: resolution === "LINK_TO_SIGNAL" ? target : null, reason: reason.trim() }, { onSuccess: () => { setOpen(false); setReason(""); } });
  return (
    <li className="intelligence-card" data-testid={`review-${item.sourceRef}`}>
      <p className="ds-small ds-strong">{item.rawText.length > 240 ? `${item.rawText.slice(0, 240)}…` : item.rawText}</p>
      <p className="ds-muted ds-xsmall">Message {item.sourceRef} · {formatIst(item.messageAt)} · read as {label(item.relation)}{item.ambiguous.length ? ` · unclear: ${item.ambiguous.join(", ")}` : ""}</p>
      {item.review && <p className="ds-small" data-testid={`review-state-${item.sourceRef}`}>{item.review.resolution === "LINK_TO_SIGNAL" ? <>You linked this to signal <Code value={item.review.linkToRef ?? ""} />.</> : <>You marked this as not a signal.</>} <span className="ds-muted ds-xsmall">{item.review.reason} · {formatIst(item.review.createdAt)}</span></p>}
      {!open && <div><Button size="sm" onClick={() => setOpen(true)} aria-expanded={false}>Change review of message {item.sourceRef}</Button></div>}
      {open && <form className="intelligence-form" onSubmit={(e) => e.preventDefault()} aria-label={`Review message ${item.sourceRef}`}>
        {canLink && (item.candidates.length > 0
          ? <SelectField id={`${k}-t`} label="Belongs to signal" value={target} onChange={(e) => setTarget(e.target.value)} options={item.candidates.map((c) => ({ value: c, label: c }))} />
          : <TextField id={`${k}-t`} label="Belongs to signal (message reference)" value={target} maxLength={120} onChange={(e) => setTarget(e.target.value)} />)}
        <TextField id={`${k}-r`} label="Your reason (at least 10 characters)" value={reason} maxLength={400} onChange={(e) => setReason(e.target.value)} />
        <div className="ds-toolbar">
          {canLink && <Button disabled={!ok || target === ""} onClick={() => send("LINK_TO_SIGNAL")}>Link to this signal</Button>}
          <Button disabled={!ok} onClick={() => send("NOT_A_SIGNAL")}>Not a signal</Button>
        </div>
        {save.isError && <WriteError e={save.error} />}
      </form>}
    </li>
  );
}

function ReplayForm({ set }: { set: SignalSetT }) {
  const ds = useQuantDatasets(), dc = useDataCentre(), queue = useQueueReplay();
  const [datasetId, setDatasetId] = useState(""), [picked, setPicked] = useState<string[]>([]), [f, setF] = useState({ name: "", capital: "1000000", lots: "1", slippageBps: "2", spreadBps: "4", maxHoldBars: "", squareOff: "true", allowShort: "false", entryValidBars: "12", minConfidence: "0.6" }), [msg, setMsg] = useState<string | null>(null), [confirm, setConfirm] = useState(false);
  const setK = (k: keyof typeof f) => (e: { target: { value: string } }) => setF((x) => ({ ...x, [k]: e.target.value }));
  const dataset = (ds.data?.datasets ?? []).find((d) => d.id === datasetId), series = dataset?.series ?? [], chosen = series.filter((s) => picked.includes(`${s.instrument}|${s.intervalSeconds}`));
  const intervals = [...new Set(chosen.map((s) => s.intervalSeconds))], terms = dc.data?.instruments ?? [], fees = dc.data?.fees ?? [];
  // contract terms and charges come ONLY from what is saved in the data centre: none is typed here and none is assumed
  const termOf = (instrument: string) => terms.filter((t) => t.instrument === instrument).sort((a, b) => Number(b.mine) - Number(a.mine) || b.effectiveFrom.localeCompare(a.effectiveFrom))[0];
  const missingTerms = chosen.filter((s) => !termOf(s.instrument)).map((s) => s.instrument), segments = [...new Set(chosen.map((s) => termOf(s.instrument)?.segment).filter((x): x is string => !!x))], missingFees = segments.filter((g) => !fees.some((x) => x.segment === g));
  const first = chosen.map((s) => s.first).filter((x): x is string => !!x).sort()[0], last = chosen.map((s) => s.last).filter((x): x is string => !!x).sort().at(-1);
  const ready = f.name.trim() !== "" && chosen.length > 0 && intervals.length === 1 && missingTerms.length === 0 && missingFees.length === 0 && !!first && !!last;
  const submit = () => {
    if (!ready || !first || !last) return; setMsg(null);
    const spec: QuantSpecT = { instruments: chosen.map((s) => s.instrument), intervalSeconds: intervals[0] as QuantSpecT["intervalSeconds"], from: first.slice(0, 10), to: last.slice(0, 10), capital: f.capital.trim(), sizing: { kind: "FIXED_LOTS", lots: Number(f.lots) },
      execution: { slippageBps: Number(f.slippageBps), spreadBps: Number(f.spreadBps), targetIndex: 0, maxHoldBars: f.maxHoldBars.trim() === "" ? null : Number(f.maxHoldBars), squareOffIntraday: f.squareOff === "true", allowShort: f.allowShort === "true", embargoBars: 0 },
      terms: Object.fromEntries(chosen.flatMap((s) => { const t = termOf(s.instrument); return t ? [[s.instrument, { lotSize: t.lotSize, tickSize: t.tickSize, segment: t.segment, source: t.source.slice(0, 200) }] as const] : []; })),
      fees: fees.filter((x) => segments.includes(x.segment)).map((x) => x.schedule) as unknown as QuantSpecT["fees"], split: { kind: "NONE" }, parameterGrid: [], seed: null };
    queue.mutate({ id: set.id, datasetId, name: f.name.trim(), spec, parameters: { entryValidBars: Number(f.entryValidBars), minConfidence: Number(f.minConfidence) } }, { onSuccess: () => { setMsg("Replay queued. It runs in the background; this page follows it."); setF((x) => ({ ...x, name: "" })); }, onSettled: () => setConfirm(false) });
  };
  return (
    <form className="intelligence-form" onSubmit={(e) => { e.preventDefault(); if (ready) setConfirm(true); }} data-testid="replay-form" aria-label="Replay against market data">
      <p className="ds-muted ds-xsmall">Each signal is scored only on bars that open after its own message. Entry, stop and targets are the signal&apos;s own; nothing is fitted. Lot size, tick size and charges are taken from the Historical Data Centre: save them there first.</p>
      <TextField id="rp-name" label="Name for this replay" value={f.name} maxLength={80} onChange={setK("name")} />
      <SelectField id="rp-ds" label="Dataset" value={datasetId} onChange={(e) => { setDatasetId(e.target.value); setPicked([]); }} options={[{ value: "", label: "Choose…" }, ...(ds.data?.datasets ?? []).map((d) => ({ value: d.id, label: `${d.datasetKey} ${d.version} (${d.provenance})` }))]} />
      {dataset && <fieldset className="intelligence-fieldset"><legend className="ds-label">Instruments to score</legend>{series.map((s) => { const k = `${s.instrument}|${s.intervalSeconds}`; return <label key={k} className="intelligence-check ds-small"><input type="checkbox" checked={picked.includes(k)} onChange={(e) => setPicked((x) => (e.target.checked ? [...x, k] : x.filter((y) => y !== k)))} /> {s.instrument} · {timeframe(s.intervalSeconds)} · {s.bars} bars</label>; })}</fieldset>}
      {intervals.length > 1 && <Callout tone="warn"><span role="alert">Choose instruments of one timeframe.</span></Callout>}
      {missingTerms.length > 0 && <Callout tone="warn"><span role="alert" data-testid="rp-missing-terms">No lot and tick size is saved for {missingTerms.join(", ")}. Add them in the Historical Data Centre: they are never assumed.</span></Callout>}
      {missingFees.length > 0 && <Callout tone="warn"><span role="alert" data-testid="rp-missing-fees">No fee schedule is saved for segment {missingFees.join(", ")}. Add one in the Historical Data Centre: charges are never assumed.</span></Callout>}
      <div className="intelligence-fields">
        <TextField id="rp-capital" label="Capital" inputMode="decimal" value={f.capital} onChange={setK("capital")} /><TextField id="rp-lots" label="Lots per signal" inputMode="numeric" value={f.lots} onChange={setK("lots")} />
        <TextField id="rp-slip" label="Slippage (basis points)" inputMode="decimal" value={f.slippageBps} onChange={setK("slippageBps")} /><TextField id="rp-spread" label="Spread (basis points)" inputMode="decimal" value={f.spreadBps} onChange={setK("spreadBps")} />
        <TextField id="rp-valid" label="Entry stays valid for (bars)" inputMode="numeric" value={f.entryValidBars} onChange={setK("entryValidBars")} /><TextField id="rp-conf" label="Least reconstruction confidence scored (0 to 1)" inputMode="decimal" value={f.minConfidence} onChange={setK("minConfidence")} />
        <TextField id="rp-hold" label="Close after this many bars (blank: no time exit)" inputMode="numeric" value={f.maxHoldBars} onChange={setK("maxHoldBars")} />
        <SelectField id="rp-sq" label="Close at the end of each session (intraday data)" value={f.squareOff} onChange={setK("squareOff")} options={[{ value: "true", label: "Yes" }, { value: "false", label: "No" }]} />
        <SelectField id="rp-short" label="Score sell signals" value={f.allowShort} onChange={setK("allowShort")} options={[{ value: "false", label: "No (they are shown as not scored)" }, { value: "true", label: "Yes" }]} />
      </div>
      <div><Button type="submit" variant="primary" disabled={!ready || queue.isPending}>Queue replay</Button></div>
      {msg && <Done testId="rp-done">{msg}</Done>}
      {queue.isError && <WriteError e={queue.error} />}
      <ConfirmDialog open={confirm} title="Queue this replay?" confirmLabel="Queue replay" busy={queue.isPending} onConfirm={submit} onClose={() => setConfirm(false)}
        body={<>&quot;{f.name.trim()}&quot; scores {chosen.length} instrument series of {dataset?.datasetKey ?? "the dataset"} against this history. It is research on past data: it places no order and changes no risk rule.</>} />
    </form>
  );
}

type Run = NonNullable<ReturnType<typeof useSignalSet>["data"]>["runs"][number];
function Results({ set, runs, loading }: { set: SignalSetT; runs: Run[]; loading: boolean }) {
  const [runId, setRunId] = useState<string | null>(null);
  if (loading) return <p role="status" className="ds-muted ds-small">Loading the replays…</p>;
  if (runs.length === 0) return <p className="ds-muted ds-small" data-testid="no-replays">No replay yet. Until one completes there is no outcome to show: none is estimated.</p>;
  return (
    <>
      <DataTable caption="Replays" rows={runs} rowKey={(r) => r.runId} onOpen={(r) => setRunId(runId === r.runId ? null : r.runId)} selected={runId} columns={[
        { key: "s", header: "Status", render: (r) => <Code value={r.status} /> },
        { key: "v", header: "Strategy version", render: (r) => `${r.strategyName} v${r.strategyVersion}` },
        { key: "w", header: "Finished", render: (r) => <span className="ds-small">{r.completedAt ? formatIst(r.completedAt) : "not yet"}</span>, sort: (r) => r.completedAt },
        { key: "t", header: "Scored trades", num: true, render: (r) => String((r.summary["trades"] as number | undefined) ?? "") },
        { key: "d", header: "Verdict", render: (r) => (r.verdict ? <Code value={r.verdict} /> : <span className="ds-muted">none yet</span>) },
      ]} />
      {runId && <RunResult key={runId} runId={runId} fixture={set.provenance !== "REAL"} />}
    </>
  );
}

/** SV-07 / OL-06: the source's own plan against TWINS's fixed (and, with an approved management policy, adaptive) paper management, read field by field from the stored summary. */
type PolicySideV = { cases: number; trades: number; wins: number; winRate: number | null; ambiguous: number; netPnl: string; meanR: number | null };
const isSide = (x: unknown): x is PolicySideV => !!x && typeof x === "object" && typeof (x as PolicySideV).trades === "number" && typeof (x as PolicySideV).netPnl === "string" && typeof (x as PolicySideV).ambiguous === "number";
function PolicyComparison({ value }: { value: unknown }) {
  const v = (value && typeof value === "object" ? value : null) as { cases?: unknown; excluded?: { count?: unknown }; source?: unknown; twins?: unknown; adaptive?: unknown; transitions?: Record<string, unknown>; rules?: { twins?: unknown; adaptive?: unknown }; note?: unknown } | null;
  if (!v || typeof v.cases !== "number" || !isSide(v.source) || !isSide(v.twins)) return <p className="ds-muted ds-small" data-testid="policy-comparison-none">No policy comparison was recorded with this replay (runs made before it existed have none).</p>;
  const rows: Array<[string, PolicySideV]> = [["The source's own plan", v.source], ["TWINS's paper management", v.twins], ...(isSide(v.adaptive) ? [["TWINS's adaptive management", v.adaptive] as [string, PolicySideV]] : [])];
  const moved = Object.entries(v.transitions ?? {}).filter(([k, n]) => typeof n === "number" && k.split("->")[0] !== k.split("->")[1]).map(([k, n]) => `${k.split("->").map((x) => label(x).toLowerCase()).join(" → ")} ${String(n)}`);
  return (
    <div data-testid="policy-comparison" className="intelligence-stack">
      <h4 className="ds-small ds-strong">The source&apos;s plan against TWINS&apos;s own management{isSide(v.adaptive) ? " (fixed and adaptive)" : ""}, on the same {v.cases} signal(s)</h4>
      <DataTable caption="Policy comparison" rows={rows} rowKey={([k]) => k} columns={[
        { key: "p", header: "Policy", render: ([k]) => <span className="ds-strong">{k}</span> }, { key: "t", header: "Trades", num: true, render: ([, x]) => x.trades },
        { key: "w", header: "Win rate", num: true, render: ([, x]) => pct(x.winRate) }, { key: "r", header: "Mean R", num: true, render: ([, x]) => fixed(x.meanR) }, { key: "n", header: "Net after costs", num: true, render: ([, x]) => formatDecimal(x.netPnl) },
        { key: "a", header: "Ambiguous (counted apart)", num: true, render: ([, x]) => x.ambiguous },
      ]} />
      <p className="ds-muted ds-small">{typeof v.rules?.twins === "string" ? `TWINS: ${v.rules.twins}. ` : ""}<span data-testid="policy-comparison-adaptive">{typeof v.rules?.adaptive === "string" ? `Adaptive: ${v.rules.adaptive}. ` : v.rules && "adaptive" in v.rules ? "Adaptive: no management policy is approved, so it was not run. " : ""}</span>{typeof v.excluded?.count === "number" && v.excluded.count > 0 ? `${v.excluded.count} signal(s) that either policy could not score are left out of both. ` : ""}{moved.length ? `Outcomes that changed: ${moved.join(" · ")}. ` : "No outcome changed. "}{typeof v.note === "string" ? v.note : ""}</p>
    </div>
  );
}

function RunResult({ runId, fixture }: { runId: string; fixture: boolean }) {
  const run = useQuantRun(runId), complete = run.data?.run.status === "COMPLETED", out = useRunOutcomes(complete ? runId : null), sens = useRunSensitivity(complete ? runId : null);
  return (
    <Panel title={`Replay ${runId.slice(0, 8)}`}>
      <div data-testid="replay-result" className="intelligence-stack">
        <Async q={run}>{(r) => {
          if (r.run.status !== "COMPLETED") return <p role="status" className="ds-small">Replay {label(r.run.status).toLowerCase()}{r.run.status === "RUNNING" ? ` (${r.run.progress}%)` : ""}{r.run.errorCode ? `: ${label(r.run.errorCode).toLowerCase()}` : ""}.</p>;
          const replay = (r.run.summary["replay"] ?? null) as { originals?: number; duplicates?: number; verifiable?: number; verifiableShare?: number | null; outcomes?: Record<string, number> } | null;
          const metrics = r.metrics ?? {}, groups = Object.keys(metrics).filter((k) => /^(ALL|CHANNEL|STYLE|ENTRY|SIDE|INSTRUMENT|FOLD):?/.test(k) && k !== "OUT_OF_SAMPLE"), m = (k: string, f: string): unknown => (metrics[k] as Record<string, unknown> | undefined)?.[f];
          const numOf = (v: unknown): number | null => (typeof v === "number" ? v : null), meta = metrics["OUTCOMES"] as { claimAgreement?: Record<string, number>; unverifiableReasons?: Record<string, number> } | undefined;
          return (
            <>
              {fixture && <Callout tone="warn"><strong>Contains test data.</strong> This result is built on fixture or simulated content. It demonstrates the calculation; it is not the channel&apos;s performance.</Callout>}
              <div data-testid="replay-summary"><KeyValue rows={[
                ["Signals", `${replay?.originals ?? 0} original · ${replay?.duplicates ?? 0} duplicates set aside`],
                ["Could be scored", `${replay?.verifiable ?? 0} of ${replay?.originals ?? 0} (${pct(replay?.verifiableShare)})`],
                ["Outcomes", Object.entries(replay?.outcomes ?? {}).sort().map(([k, v]) => `${label(k).toLowerCase()} ${v}`).join(" · ") || "none"],
                ["Not scored because", <span key="n" className="ds-small">{Object.entries(meta?.unverifiableReasons ?? {}).map(([k, v]) => `${label(k).toLowerCase()} ${v}`).join(" · ") || "nothing was left unscored"}</span>],
                ["The channel's own result claims", <span key="c" className="ds-small">{Object.entries(meta?.claimAgreement ?? {}).map(([k, v]) => `${label(k).toLowerCase()} ${v}`).join(" · ") || "none"} · a claim is compared with the replay and never decides an outcome</span>],
                ["Result checksum", r.run.resultChecksum ? <Hash value={r.run.resultChecksum} /> : "none"],
              ]} /></div>
              <h4 className="ds-small ds-strong">Performance by channel, style and period</h4>
              <DataTable caption="Replay performance" rows={groups} rowKey={(k) => k} columns={[
                { key: "g", header: "Group", render: (k) => label(k.replace(":", " · ")) }, { key: "t", header: "Trades", num: true, render: (k) => String(m(k, "trades") ?? 0) },
                { key: "w", header: "Win rate", num: true, render: (k) => pct(numOf(m(k, "winRate"))) }, { key: "r", header: "Mean R", num: true, render: (k) => fixed(numOf(m(k, "expectancyR"))) },
                { key: "p", header: "Profit factor", num: true, render: (k) => fixed(numOf(m(k, "profitFactor"))) }, { key: "n", header: "Net after costs", num: true, render: (k) => formatDecimal(String(m(k, "netProfit") ?? "0")) },
                { key: "c", header: "Charges", num: true, render: (k) => formatDecimal(String(m(k, "totalCosts") ?? "0")) },
              ]} />
              <PolicyComparison value={r.run.summary["policyComparison"]} />
              {r.report && <>
                <h4 className="ds-small ds-strong">Validation: <Code value={r.report.verdict} /></h4>
                <p className="ds-muted ds-small">Policy {r.report.policyVersion}. These are research gates on past data, not a guarantee of profit.</p>
                <DataTable caption="Validation criteria" rows={r.report.criteria} rowKey={(c) => c.id} columns={[
                  { key: "t", header: "Criterion", render: (c) => c.title },
                  { key: "p", header: "Result", render: (c) => (c.pass === null ? <Badge tone="off">Not measurable</Badge> : c.pass ? <Badge tone="ok">Pass</Badge> : <Badge tone="warn">{c.mandatory ? "Fail" : "Note"}</Badge>) },
                  { key: "o", header: "Observed", render: (c) => <span className="ds-small">{c.observed}</span> }, { key: "r", header: "Required", render: (c) => <span className="ds-small">{c.required}</span> },
                ]} />
              </>}
              {sens.data && <p className="ds-small" data-testid="replay-sensitivity">Gate sensitivity: {sens.data.rows.filter((x) => x.changes).length === 0 ? "no single gate, made stricter or looser, changes this verdict." : `${sens.data.rows.filter((x) => x.changes).map((x) => `${x.gate} at ${x.value} gives ${label(x.verdict).toLowerCase()}`).join("; ")}.`}</p>}
              <h4 className="ds-small ds-strong">Each signal</h4>
              <Async q={out} isEmpty={(o) => o.outcomes.length === 0} empty={<EmptyState title="No signal outcome recorded" />}>{(o) => (
                <DataTable caption="Signal outcomes" rows={o.outcomes} rowKey={(x) => x.signalId} columns={[
                  { key: "r", header: "Message", render: (x) => x.sourceRef }, { key: "o", header: "Outcome", render: (x) => <Code value={x.outcome} /> },
                  { key: "w", header: "Why", render: (x) => <span className="ds-small">{x.reason ? label(x.reason).toLowerCase() : ""}</span> },
                  { key: "n", header: "Net after costs", num: true, render: (x) => (x.netPnl === null ? <span className="ds-muted">no trade</span> : formatDecimal(x.netPnl)) },
                  { key: "t", header: "Targets hit", num: true, render: (x) => String((x.evidence["targetsHit"] as number | undefined) ?? "") },
                  { key: "c", header: "Channel's claim", render: (x) => <span className="ds-small">{label(String(x.evidence["claimAgreement"] ?? "")).toLowerCase()}</span> },
                ]} />
              )}</Async>
            </>
          );
        }}</Async>
      </div>
    </Panel>
  );
}
