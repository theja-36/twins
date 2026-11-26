"use client";
/**
 * Integration Hub → Advanced → Web intelligence (Crawlee, 20 Nov 2026). Simple by default: a list of website sources with one status and one action each, and "Add a website". Everything else is one click down,
 * inside a source: what is still needed before it can run (each step with its one action), the extraction rules (a form, a preview of the real site, version history with approve / reject), and its crawl jobs
 * (retry now, cancel, replay, and every page each crawl fetched). Nothing is decided in the browser: every control calls a real backend route and the screen re-reads the server's answer.
 * Never folded: a hold (the site changed, refused, challenged or disallowed us) and any refusal.
 */
import Link from "next/link";
import { useMemo, useRef, useState } from "react";
import { newIdempotencyKey } from "@/api/approvalHooks";
import { useCreateIntegration, useIntegrationAction, useIntegrationInstances } from "@/api/integrationHooks";
import { useDecideNewsApproval, useNewsAction } from "@/api/newsHooks";
import { useWebCrawl, useWebDecide, useWebJob, useWebJobAction, useWebPreview, useWebPropose, useWebResume, useWebSource, useWebSources, webCode, webError, type WebPreviewT, type WebSourceRowT, type WebTermsT, type WebVersionT } from "@/api/webHooks";
import { deriveState } from "@/state/dataState";
import { formatIst } from "@/lib/format";
import { Banner, Brief, Button, Explain, Field } from "@/ui/primitives";
import { TermsEvidenceFields, TermsEvidenceSummary, useTermsEvidenceForm } from "./TermsEvidence";
import { Dialog } from "@/ui/dialog";
import { DataTable } from "@/ui/table";
import { DataRegion } from "@/ui/state";
import { LoadedAt, Section, label } from "@/components/desk/parts";

const when = (v: string | null | undefined): string => (v ? formatIst(v) : "never");
/** Whole-number DISPLAY formatting (units only: bytes as KB, milliseconds as seconds); nothing is calculated here. */
const whole = new Intl.NumberFormat("en-IN", { maximumFractionDigits: 0 }), n0 = (v: number): string => whole.format(v);
const host = (u: string | null): string => { try { return u ? new URL(u).hostname : ""; } catch { return ""; } };
function ErrorLine({ e }: { e: unknown }) { const x = webError(e); return <Banner tone="info" label={x.title.toUpperCase()}>{x.detail}</Banner>; }

/** One plain status per source, from server facts only. */
export function webStatus(s: WebSourceRowT): { text: string; cls: string } {
  if (s.disconnected) return { text: "Disconnected", cls: "b-na" };
  if (s.hold !== "NONE") return { text: "On hold", cls: "b-warn" };
  if (!s.licenceApproved) return { text: s.terms.status === "PENDING" && s.terms.matchesCurrent ? "Terms review waiting" : "Needs terms approval", cls: "b-neutral" };
  if (!s.approvedVersion) return { text: "Needs approved rules", cls: "b-neutral" };
  if (s.adminState !== "ENABLED") return { text: "Off", cls: "b-na" };
  if (s.lastJob && (s.lastJob.status === "PROCESSING" || s.lastJob.status === "PENDING")) return { text: "Crawling", cls: "b-neutral" };
  return { text: "On", cls: "b-ok" };
}

/** Which check the last connection test stopped at, in words (fixed codes from the web adapter; a test recorded before 21 Nov 2026 has none). */
const CHECK_TEXT: Record<string, string> = {
  REACHED: "the start page answered normally",
  SETTINGS_INVALID: "the start page or the allowed domains in the connection settings are not valid",
  START_PAGE_NOT_ALLOWED: "the start page is not a public https address inside the allowed domains",
  ROBOTS_DISALLOWED: "the site's robots.txt does not allow the start page to be crawled",
  ROBOTS_REFUSED: "the site refused to serve its robots.txt, and TWINS then treats the site as not to be crawled",
  ROBOTS_UNREACHABLE: "the site's robots.txt could not be read, and TWINS then treats the site as not to be crawled",
  ROBOTS_TOO_LARGE: "the site's robots.txt is too large to read, and TWINS then treats the site as not to be crawled",
  PAGE_REFUSED: "the site refused the start page",
  PAGE_RATE_LIMITED: "the site asked TWINS to slow down",
  PAGE_SERVER_ERROR: "the site answered with a server error",
  PAGE_BAD_RESPONSE: "the site answered the start page with an unexpected status",
  ADDRESS_REFUSED: "the site's name does not lead to a public address",
  RESPONSE_TOO_LARGE: "the start page is larger than TWINS reads",
  EGRESS_REFUSED: "TWINS's address policy refused a request (for example a redirect to a host outside the allowed domains)",
  TIMEOUT: "the site did not answer in time",
  NETWORK: "the site could not be reached",
  TERMS_NOT_APPROVED: "TWINS did not contact the website: its terms must be approved first (with the reviewed text on record)",
  TERMS_OUTDATED: "TWINS did not contact the website: the terms approval is for a different website than the connection points at now",
  TERMS_EVIDENCE_MISSING: "TWINS did not contact the website: the terms approval has no reviewed text on record",
};
/** Phase 2.1: why TWINS will not contact the website yet (nothing is fetched before its terms are approved with the reviewed text on record) */
export const FETCH_REFUSAL_TEXT: Record<string, string> = {
  TERMS_NOT_APPROVED: "TWINS contacts this website only after an administrator approves its terms. Until then nothing is fetched: no test, no preview, no crawl.",
  TERMS_OUTDATED: "The terms approval is for a different website than the connection points at now, so TWINS does not contact it. Request a review of the current website.",
  TERMS_EVIDENCE_MISSING: "The terms approval has no reviewed terms text on record, so TWINS does not contact the website. Request the review again.",
  SETTINGS_INVALID: "The start page and allowed domains must be valid before anything else.", DISCONNECTED: "The connection is disconnected.", NOT_A_WEBSITE: "Not a website connection.",
};
export function testCheckText(t: { ok: boolean | null; errorCode: string | null; check: string | null; httpStatus: string | null } | null | undefined): string | null {
  if (!t || t.ok === null) return null;
  if (t.ok) return "The last test passed.";
  const http = t.httpStatus && /^\d{3}$/.test(t.httpStatus) ? ` (HTTP ${t.httpStatus})` : "";
  if (t.check) return `The last test failed: ${CHECK_TEXT[t.check] ?? webCode(t.check)}${http}.`;
  return `The last test failed (${t.errorCode ? webCode(t.errorCode) : "no reason recorded"}). Test again to see which check failed.`;
}

/** Website terms (Phase 1, 21 Nov 2026): the request names the website and its terms page; an administrator approves it with a confirmation and a note; it counts only for the website the connection points at now. */
function termsStatus(t: WebTermsT): string {
  if (t.approved) return "Approved";
  if (t.status === "PENDING") return t.matchesCurrent ? "Waiting for an administrator" : "Waiting, but for a different website";
  if (t.status === "APPROVED") return "Approved for a different website";
  return t.status === "REJECTED" ? "Rejected" : t.status === "REVOKED" ? "Revoked" : "Not requested";
}
function TermsCard({ sourceId, terms }: { sourceId: string; terms: WebTermsT }) {
  const req = useNewsAction(), decide = useDecideNewsApproval(), ev = useTermsEvidenceForm(), [url, setUrl] = useState(""), [dlg, setDlg] = useState<null | "APPROVED" | "REJECTED" | "REVOKE">(null), [read, setRead] = useState(false), [note, setNote] = useState("");
  const site = terms.current, asked = terms.requestedFor, outdated = !terms.matchesCurrent && (terms.status === "PENDING" || terms.status === "APPROVED");
  const canRequest = terms.status === "NONE" || terms.status === "REJECTED" || terms.status === "REVOKED", u = url.trim(), urlOk = /^https:\/\/\S+$/.test(u) && u.length <= 500;
  const by = terms.decidedBySelf ? "you" : terms.decidedByRef ? `another administrator (${terms.decidedByRef})` : "an administrator";
  const close = () => { setDlg(null); setRead(false); setNote(""); ev.reset(); }, err = req.error ?? decide.error, busy = req.isPending || decide.isPending;
  const act = () => {
    if (!terms.approvalId || !dlg) return;
    if (dlg === "REVOKE") req.mutate({ id: sourceId, path: `approvals/${terms.approvalId}/revoke`, body: note.trim() ? { reason: note.trim() } : {} }, { onSuccess: close });
    else if (dlg === "APPROVED") { const body = ev.body(); if (body) decide.mutate({ approvalId: terms.approvalId, decision: dlg, note: note.trim(), evidence: body }, { onSuccess: close }); }
    else decide.mutate({ approvalId: terms.approvalId, decision: dlg, ...(note.trim() ? { note: note.trim() } : {}) }, { onSuccess: close });
  };
  return (
    <section className="grid" aria-labelledby="wi-terms-h" data-testid="web-terms">
      <h3 id="wi-terms-h" tabIndex={-1} className="small">Website terms</h3>
      <dl className="kv stack">
        <dt>Website</dt><dd>{site ? <>{site.startUrl}<span className="xs muted"> · allowed: {site.allowedDomains.join(", ")}</span></> : "the connection's start page or allowed domains are not valid"}</dd>
        <dt>Status</dt><dd><span className={`badge ${terms.approved ? "b-ok" : terms.status === "PENDING" && terms.matchesCurrent ? "b-neutral" : "b-na"}`} data-testid="web-terms-status">{termsStatus(terms)}</span></dd>
        {terms.termsUrl && <><dt>Terms page</dt><dd><a href={terms.termsUrl} target="_blank" rel="noopener noreferrer nofollow">{terms.termsUrl}</a></dd></>}
        {terms.requestedAt && <><dt>Requested</dt><dd>{when(terms.requestedAt)}</dd></>}
        {/* 0080: the decision and a revocation are recorded apart, so who approved stays visible after a revocation */}
        {terms.decidedAt && <><dt>{terms.status === "REJECTED" ? "Rejected" : "Approved"}</dt><dd>{when(terms.decidedAt)} by {by}{terms.note ? ` · “${terms.note}”` : ""}</dd></>}
        {!terms.decidedAt && terms.decidedBySource === "NOT_RECORDED" && <><dt>Approved</dt><dd data-testid="web-terms-not-recorded">who approved and when was never recorded (revoked before migration 0080)</dd></>}
        {terms.revokedAt && <><dt>Revoked</dt><dd data-testid="web-terms-revoked">{when(terms.revokedAt)} by {terms.revokedBySelf ? "you" : terms.revokedByRef ? `another administrator (${terms.revokedByRef})` : "an administrator"}{terms.revocationReason ? ` · ${terms.revocationReason}` : ""}</dd></>}
      </dl>
      {terms.approvalId && (terms.status === "APPROVED" || terms.status === "REVOKED") && <TermsEvidenceSummary evidence={terms.evidence} decidedBySource={terms.decidedBySource} approvalId={terms.approvalId} instanceId={sourceId} />}
      {!terms.fetchAllowed && terms.fetchRefusal && <p className="xs m-0" data-testid="web-fetch-refusal">{FETCH_REFUSAL_TEXT[terms.fetchRefusal] ?? terms.fetchRefusal}</p>}
      {outdated && asked && <Banner tone="warn" label="OUTDATED">This {terms.status === "PENDING" ? "request" : "approval"} is for {asked.startUrl} ({asked.allowedDomains.join(", ")}), but the connection now points at {site?.startUrl ?? "another address"}. {terms.status === "PENDING" ? "Reject it, then request a review of the current website." : "It does not count: request a review of the current website."}</Banner>}
      {canRequest && site && <form className="grid" data-testid="web-terms-request" onSubmit={(e) => { e.preventDefault(); if (urlOk) req.mutate({ id: sourceId, path: "licence-request", body: { termsUrl: u } }, { onSuccess: () => setUrl("") }); }}>
        <Field id="wi-terms-url" label="Terms page of this website (https)" value={url} maxLength={500} hint="An administrator reads this page and approves only if it allows automated collection of headlines, links and short excerpts. TWINS records the address; it does not read the page." onChange={(e) => setUrl(e.target.value)} />
        <div><Button type="submit" disabled={busy || !urlOk}>Request terms review</Button></div>
      </form>}
      {terms.status === "PENDING" && terms.approvalId && <div className="row">
        {terms.matchesCurrent && !terms.secondAdminRequired && <Button variant="primary" disabled={busy} onClick={() => setDlg("APPROVED")}>Approve the terms…</Button>}
        {terms.matchesCurrent && terms.secondAdminRequired && <p className="small m-0" data-testid="web-terms-second-admin">The platform owner&apos;s policy requires a <b>second administrator</b> to approve your request; it is waiting for them.</p>}
        <Button disabled={busy} onClick={() => setDlg("REJECTED")}>Reject the request…</Button>
        <Link className="small" href="/admin/news-approvals">All requests in News Source Approvals</Link>
      </div>}
      {terms.status === "APPROVED" && terms.approvalId && <div><Button disabled={busy} onClick={() => setDlg("REVOKE")}>Revoke the approval…</Button></div>}
      {err && <ErrorLine e={err} />}
      <Dialog open={dlg !== null} onClose={() => { if (!busy) close(); }} title={dlg === "APPROVED" ? "Approve the website terms" : dlg === "REJECTED" ? "Reject the terms request" : "Revoke the terms approval"}
        actions={<Button variant={dlg === "APPROVED" ? "primary" : "default"} disabled={busy || (dlg === "APPROVED" && !(read && note.trim().length >= 10 && ev.valid))} aria-busy={busy} onClick={act}>{dlg === "APPROVED" ? "Approve" : dlg === "REJECTED" ? "Reject" : "Revoke"}</Button>}>
        {dlg === "APPROVED" && <>
          <p>Website: <b>{asked?.startUrl}</b> ({asked?.allowedDomains.join(", ")}). Terms page: {terms.termsUrl ? <a href={terms.termsUrl} target="_blank" rel="noopener noreferrer nofollow">{terms.termsUrl}</a> : "not named"}.</p>
          <p className="xs muted">You requested this review; the platform owner&apos;s policy allows the same administrator to approve it. Your decision is recorded with your note and the time, and cannot be changed afterwards.</p>
          <label className="cluster small"><input type="checkbox" checked={read} onChange={(e) => setRead(e.target.checked)} /> I have read these terms, and they allow automated collection of headlines, links and short excerpts for research.</label>
          <TermsEvidenceFields form={ev} idPrefix="wi-terms" termsUrl={terms.termsUrl} />
          <Field id="wi-terms-note" label="What you checked (at least 10 characters)" value={note} maxLength={500} onChange={(e) => setNote(e.target.value)} />
        </>}
        {dlg === "REJECTED" && <><p>The website stays off. A new review can be requested afterwards.</p><Field id="wi-terms-note-r" label="Why (optional, recorded with the decision)" value={note} maxLength={500} onChange={(e) => setNote(e.target.value)} /></>}
        {dlg === "REVOKE" && <><p>From then on nothing is fetched from this website (each crawl stops before its first request), and the connection cannot be turned on again until a new review is approved. Who approved it stays on record.</p><Field id="wi-terms-revoke-reason" label="Why (recorded with the revocation)" value={note} maxLength={500} onChange={(e) => setNote(e.target.value)} /></>}
      </Dialog>
    </section>
  );
}

type FieldKey = "title" | "publishedAt" | "summary";
type Rules = Record<string, unknown> & { discovery: Record<string, unknown>; fetch: Record<string, unknown>; extract: Record<string, Array<Record<string, unknown>>>; politeness: Record<string, unknown> };
const FIELD_LABEL: Record<FieldKey, string> = { title: "Headline", publishedAt: "Publication time", summary: "Summary" };

function RuleEditor({ sourceId, start, initial, basedOn, browserAvailable, onSaved, fetchAllowed = true }: { sourceId: string; start: string; initial: Record<string, unknown> | null; basedOn: number | null; browserAvailable: boolean; onSaved: () => void; fetchAllowed?: boolean }) {
  const seed = (): Rules => JSON.parse(JSON.stringify(initial ?? { schema: 1, discovery: { mode: "LISTING", startUrls: [start], linkSelector: "a[href]", maxArticlesPerRun: 30, recheckHours: 24 }, fetch: { mode: "HTTP" }, extract: { title: [{ from: "meta", selector: "og:title" }], publishedAt: [{ from: "meta", selector: "article:published_time" }], summary: [{ from: "meta", selector: "description" }] }, metadata: [], validation: { minTitleChars: 10, minBodyChars: 0, maxAgeDays: null }, politeness: { requestsPerMinute: 12, maxConcurrency: 1 } })) as Rules;
  const [rules, setRules] = useState<Rules>(seed), [json, setJson] = useState(""), [jsonErr, setJsonErr] = useState<string | null>(null), [note, setNote] = useState("");
  const preview = useWebPreview(), propose = useWebPropose(), d = rules.discovery;
  const patch = (path: "discovery" | "fetch" | "politeness", k: string, v: unknown) => setRules({ ...rules, [path]: { ...rules[path], [k]: v } });
  const first = (k: FieldKey) => (rules.extract[k]?.[0] ?? { from: "css", selector: "" }) as { from: string; selector: string; attribute?: string };
  const setFirst = (k: FieldKey, v: { from: string; selector: string; attribute?: string }) => { const rest = (rules.extract[k] ?? []).slice(1), x = { from: v.from, selector: v.selector, ...(v.attribute ? { attribute: v.attribute } : {}) }; setRules({ ...rules, extract: { ...rules.extract, [k]: v.selector ? [x, ...rest] : rest } }); };
  const applyJson = () => { setJsonErr(null); try { const v = JSON.parse(json) as unknown; if (!v || typeof v !== "object" || Array.isArray(v)) throw new Error(); setRules(v as Rules); } catch { setJsonErr("This is not a JSON object."); } };
  const issues = preview.data?.issues ?? [];
  return (
    <form className="grid" data-testid="web-rule-editor" onSubmit={(e) => { e.preventDefault(); propose.mutate({ sourceId, rules, ...(note.trim() ? { note: note.trim() } : {}), ...(basedOn ? { basedOnVersion: basedOn } : {}) }, { onSuccess: () => { setNote(""); onSaved(); } }); }}>
      <h3 className="small">New version of the rules</h3>
      <div className="field"><label htmlFor="wr-mode">How articles are found</label><select id="wr-mode" className="input" value={String(d["mode"])} onChange={(e) => patch("discovery", "mode", e.target.value)}>
        <option value="LISTING">Follow links on a listing page</option><option value="LISTING_ITEMS">Read items on a listing page</option><option value="FEED">The site's own RSS / Atom feed</option><option value="SITEMAP">The site's XML sitemap</option></select></div>
      <div className="field"><label htmlFor="wr-starts">Start addresses (one per line)</label><textarea id="wr-starts" className="input" rows={2} maxLength={1600} value={((d["startUrls"] as string[] | undefined) ?? []).join("\n")} onChange={(e) => patch("discovery", "startUrls", e.target.value.split("\n").map((x) => x.trim()).filter(Boolean))} /></div>
      {d["mode"] === "LISTING" && <Field id="wr-link" label="Links to follow (CSS selector)" value={String(d["linkSelector"] ?? "")} maxLength={200} onChange={(e) => patch("discovery", "linkSelector", e.target.value)} />}
      {d["mode"] === "LISTING_ITEMS" && <Field id="wr-item" label="One item (CSS selector)" value={String(d["itemSelector"] ?? "")} maxLength={200} onChange={(e) => patch("discovery", "itemSelector", e.target.value)} />}
      {(d["mode"] === "LISTING" || d["mode"] === "SITEMAP") && <Field id="wr-pat" label="Article addresses must match (optional pattern)" value={String(d["articleUrlPattern"] ?? "")} maxLength={200} onChange={(e) => patch("discovery", "articleUrlPattern", e.target.value || undefined)} />}
      {(["title", "publishedAt", "summary"] as const).map((k) => { const f = first(k); return (
        <div key={k} className="row" data-testid={`wr-field-${k}`}>
          <div className="field"><label htmlFor={`wr-${k}-from`}>{FIELD_LABEL[k]}: from</label><select id={`wr-${k}-from`} className="input" value={f.from} onChange={(e) => setFirst(k, { ...f, from: e.target.value })}><option value="css">Page element (CSS)</option><option value="meta">Meta tag</option><option value="jsonld">Structured data (JSON-LD)</option></select></div>
          <Field id={`wr-${k}-sel`} label={`${FIELD_LABEL[k]}: selector`} value={f.selector} maxLength={200} onChange={(e) => setFirst(k, { ...f, selector: e.target.value })} />
          {f.from === "css" && <Field id={`wr-${k}-attr`} label={`${FIELD_LABEL[k]}: attribute (optional)`} value={f.attribute ?? ""} maxLength={60} onChange={(e) => setFirst(k, { ...f, attribute: e.target.value })} />}
        </div>); })}
      <div className="row">
        <div className="field"><label htmlFor="wr-fetch">Page rendering</label><select id="wr-fetch" className="input" value={String(rules.fetch["mode"])} onChange={(e) => patch("fetch", "mode", e.target.value)}><option value="HTTP">Plain HTTP (fast)</option><option value="BROWSER">Headless browser (pages that need JavaScript)</option></select></div>
        <Field id="wr-rpm" label="Requests per minute (1-60)" inputMode="numeric" maxLength={2} value={String(rules.politeness["requestsPerMinute"] ?? "")} onChange={(e) => patch("politeness", "requestsPerMinute", Number(e.target.value))} />
        <Field id="wr-max" label="Articles per crawl (1-200)" inputMode="numeric" maxLength={3} value={String(d["maxArticlesPerRun"] ?? "")} onChange={(e) => patch("discovery", "maxArticlesPerRun", Number(e.target.value))} />
      </div>
      {rules.fetch["mode"] === "BROWSER" && !browserAvailable && <Banner tone="info" label="BROWSER">Browser rendering is not installed on this server: a crawl with these rules would stop with that reason. Plain HTTP works now.</Banner>}
      <details className="more"><summary>Edit all rules as JSON (metadata fields, fallbacks, limits)</summary>
        <div className="grid">
          <div className="field"><label htmlFor="wr-json">Rules (JSON)</label><textarea id="wr-json" className="input mono" rows={10} maxLength={12000} value={json || JSON.stringify(rules, null, 2)} onChange={(e) => setJson(e.target.value)} /></div>
          {jsonErr && <p role="alert" className="small">{jsonErr}</p>}
          <div><Button onClick={applyJson}>Use this JSON</Button></div>
        </div>
      </details>
      <Field id="wr-note" label="Note for the history (optional)" value={note} maxLength={500} onChange={(e) => setNote(e.target.value)} />
      <div className="row">
        <Button disabled={preview.isPending || !fetchAllowed} aria-busy={preview.isPending} onClick={() => preview.mutate({ sourceId, rules })}>Preview on the live site</Button>
        <Button type="submit" variant="primary" disabled={propose.isPending || !fetchAllowed}>Save as a new version</Button>
      </div>
      {!fetchAllowed && <p className="xs m-0" data-testid="web-rules-fetch-blocked">Previews and new versions read the live site, so they wait until the website&apos;s terms are approved.</p>}
      {issues.length > 0 && <Banner tone="warn" label="RULES NOT VALID"><ul className="small m-0" data-testid="web-rule-issues">{issues.map((i) => <li key={`${i.path}${i.code}`}><b>{i.path || "rules"}</b>: {i.message}</li>)}</ul></Banner>}
      {preview.isError && <ErrorLine e={preview.error} />}
      {propose.isError && <ErrorLine e={propose.error} />}
      {propose.data && <p role="status" className="small" data-testid="web-proposed"><b>Version {propose.data.version.version} saved as a draft.</b> {propose.data.baselineCaptured ? "The site's current structure was recorded with it." : `No structure was recorded (${webCode(propose.data.previewStop) || "preview failed"}); changes on the site cannot be compared until a version is saved from a working preview.`} It runs only after an administrator approves it.</p>}
      {preview.data?.result && <PreviewResult r={preview.data.result} />}
    </form>
  );
}

function PreviewResult({ r }: { r: NonNullable<WebPreviewT["result"]> }) {
  return (
    <section className="grid" aria-label="Preview result" data-testid="web-preview">
      {r.stop && <Banner tone="warn" label="STOPPED">{webCode(r.stop.code)}</Banner>}
      {r.feedHint && <Banner tone="info" label="FEED">This site publishes a feed ({r.feedHint}). A feed is the better source: add it under News sources when its terms allow.</Banner>}
      <p className="small">{r.items.length} article{r.items.length === 1 ? "" : "s"} read · {r.stats["requests"] ?? 0} requests · robots.txt: {r.robots.map((x) => `${host(x.origin)} ${label(x.status).toLowerCase()}${x.crawlDelaySecs ? `, ${x.crawlDelaySecs}s delay` : ""}`).join("; ") || "not reached"}</p>
      {r.items.length > 0 && <DataTable wide caption="Extracted articles" rows={r.items} rowKey={(i) => i.url} columns={[
        { key: "t", header: "Headline", wrap: true, render: (i) => i.fields["title"]?.value ?? <span className="badge b-warn">missing</span> },
        { key: "p", header: "Published", render: (i) => (i.publishedAt ? formatIst(i.publishedAt) : <span className="badge b-warn">{webCode(i.publishedProblem) || "missing"}</span>) },
        { key: "s", header: "Summary", wrap: true, hideOnMobile: true, render: (i) => <span className="xs">{i.fields["summary"]?.value ?? ""}</span> },
        { key: "u", header: "Address", wrap: true, hideOnMobile: true, render: (i) => <span className="xs mono">{i.url}</span> },
      ]} />}
      <details className="more"><summary>Every page the preview fetched</summary>
        <DataTable wide caption="Preview pages" rows={r.pages} rowKey={(p) => `${p.kind}${p.url}`} columns={[{ key: "k", header: "Kind", render: (p) => label(p.kind).toLowerCase() }, { key: "s", header: "Result", wrap: true, render: (p) => `${webCode(p.status)}${p.reason ? ` · ${webCode(p.reason)}` : ""}` }, { key: "u", header: "Address", wrap: true, render: (p) => <span className="xs mono">{p.url}</span> }]} />
      </details>
    </section>
  );
}

function Versions({ sourceId, versions, secondAdminRequired }: { sourceId: string; versions: WebVersionT[]; secondAdminRequired: boolean }) {
  const decide = useWebDecide(), [note, setNote] = useState("");
  const draft = versions.find((v) => v.status === "DRAFT"), ownBlocked = !!draft && secondAdminRequired && draft.createdBySelf;
  return (
    <div className="grid" data-testid="web-versions">
      {draft && <div className="grid" data-testid="web-draft">
        <p className="small"><b>Version {draft.version} is waiting for a decision.</b> {draft.baseline ? "Saved from a working preview." : "Saved without a recorded structure."} Approving it replaces the approved version; nothing else ever does.</p>
        {draft.stale && <Banner tone="warn" label="OUTDATED">This version was written for {draft.siteStartUrl ?? "another website"}, but the connection now points elsewhere. It cannot be approved: reject it and propose rules for the current website.</Banner>}
        {ownBlocked && !draft.stale && <p className="small" data-testid="web-rules-second-admin">You proposed this version. The platform owner&apos;s policy requires a <b>second administrator</b> to approve it: they decide it in <Link href="/admin/news-approvals">News Source Approvals</Link>.</p>}
        <Field id="wv-note" label="Decision note (optional)" value={note} maxLength={500} onChange={(e) => setNote(e.target.value)} />
        <div className="row"><Button variant="primary" disabled={decide.isPending || ownBlocked || draft.stale} onClick={() => decide.mutate({ sourceId, versionId: draft.id, decision: "APPROVED", ...(note ? { note } : {}) })}>Approve version {draft.version}</Button><Button disabled={decide.isPending} onClick={() => decide.mutate({ sourceId, versionId: draft.id, decision: "REJECTED", ...(note ? { note } : {}) })}>Reject{" "}<span className="sr">version {draft.version}</span></Button></div>
        {decide.isError && <ErrorLine e={decide.error} />}
      </div>}
      {versions.length === 0 ? <p className="small muted">No version yet.</p> : <DataTable caption="Rule versions" rows={versions} rowKey={(v) => v.id} columns={[
        { key: "v", header: "Version", render: (v) => <b>{v.version}</b> }, { key: "s", header: "Status", render: (v) => <span className={`badge ${v.status === "APPROVED" && !v.stale ? "b-ok" : v.status === "DRAFT" ? "b-neutral" : "b-na"}`}>{label(v.status).toLowerCase()}{v.stale ? " · outdated" : ""}</span> },
        { key: "c", header: "Saved", render: (v) => <span className="xs">{when(v.createdAt)}</span> }, { key: "d", header: "Decided", hideOnMobile: true, render: (v) => <span className="xs">{v.decidedAt ? `${when(v.decidedAt)}${v.decidedByRef ? ` by ${v.decidedBySelf ? "its proposer" : v.decidedByRef}` : ""}` : ""}{v.decisionNote ? ` · ${v.decisionNote}` : ""}{v.invalidatedAt ? ` · invalidated ${when(v.invalidatedAt)} by ${v.invalidatedBySelf ? "you" : v.invalidatedByRef ?? "an administrator"}: ${v.invalidationReason ?? ""}` : ""}</span> },
        { key: "w", header: "Website", hideOnMobile: true, render: (v) => <span className="xs">{v.siteStartUrl ?? "not recorded"}</span> },
        { key: "h", header: "Fingerprint", hideOnMobile: true, render: (v) => <span className="xs mono" title={v.rulesSha256}>{v.rulesSha256.slice(0, 12)}</span> },
      ]} />}
    </div>
  );
}

function JobDetail({ jobId, onClose }: { jobId: string; onClose: () => void }) {
  const j = useWebJob(jobId), s = j.data?.job.stats ?? {}, n = (k: string): string => String(typeof s[k] === "number" ? s[k] : 0);
  return (
    <section className="grid" aria-label="Crawl details" data-testid="web-job-detail">
      <div className="row"><h3 className="small m-0">Crawl details</h3><Button onClick={onClose}>Close{" "}<span className="sr">crawl details</span></Button></div>
      <DataRegion state={deriveState({ loading: j.isLoading, error: j.error, hasData: !!j.data, empty: false, privateRoute: true })} what="crawl" onRetry={() => void j.refetch()}>
        {j.data && <>
          <dl className="kv stack" data-testid="web-job-usage"><dt>Result</dt><dd>{webCode(j.data.job.outcome ?? j.data.job.status)}</dd><dt>Attempts</dt><dd>{j.data.job.attemptCount} of {j.data.job.maxAttempts}</dd>
            <dt>Resources</dt><dd>{n("requests")} requests · {n0(Number(n("bytes")) / 1024)} KB · {n0(Number(n("durationMs")) / 1000)} s · {n("pagesFetched")} pages{Number(n("browserPages")) > 0 ? ` · ${n("browserPages")} browser pages` : ""}</dd>
            <dt>Evidence</dt><dd>{n("inserted")} new · {n("duplicates")} already held · {n("rejected")} rejected</dd>{j.data.job.lastError && <><dt>Last error</dt><dd>{webCode(j.data.job.lastError)}</dd></>}</dl>
          <DataTable wide caption="Pages fetched" rows={j.data.observations} rowKey={(o) => o.id} columns={[
            { key: "w", header: "Fetched", render: (o) => <span className="xs">{when(o.fetchedAt)}</span> }, { key: "k", header: "Kind", hideOnMobile: true, render: (o) => label(o.kind).toLowerCase() },
            { key: "s", header: "Result", wrap: true, render: (o) => <span className="xs">{webCode(o.status)}{o.reason ? ` · ${webCode(o.reason)}` : ""}{o.httpStatus ? ` · HTTP ${o.httpStatus}` : ""}</span> },
            { key: "u", header: "Address", wrap: true, render: (o) => <span className="xs mono">{o.url}</span> },
            { key: "h", header: "Content hash", hideOnMobile: true, render: (o) => <span className="xs mono" title={o.contentSha256 ?? o.bodySha256 ?? ""}>{(o.contentSha256 ?? o.bodySha256 ?? "").slice(0, 10)}</span> },
          ]} />
          {j.data.runs.length > 0 && <p className="xs muted">Collection runs (one per attempt): {j.data.runs.map((r) => `${label(r.status).toLowerCase()} ${r.inserted} new${r.errorCode ? ` (${webCode(r.errorCode)})` : ""}`).join(" · ")}</p>}
        </>}
      </DataRegion>
    </section>
  );
}

function Jobs({ jobs }: { jobs: NonNullable<ReturnType<typeof useWebSource>["data"]>["jobs"] }) {
  const act = useWebJobAction(), [open, setOpen] = useState<string | null>(null);
  return (
    <div className="grid" data-testid="web-jobs">
      {act.isError && <ErrorLine e={act.error} />}
      {jobs.length === 0 ? <p className="small muted">No crawls yet.</p> : <DataTable wide caption="Crawls" rows={jobs} rowKey={(j) => j.id} selectedKey={open ?? undefined} columns={[
        { key: "w", header: "Requested", render: (j) => <span className="xs">{when(j.createdAt)}</span> }, { key: "t", header: "By", hideOnMobile: true, render: (j) => label(j.trigger).toLowerCase() },
        { key: "s", header: "Status", render: (j) => <span className={`badge ${j.status === "COMPLETED" ? "b-ok" : j.status === "DEAD_LETTER" || j.status === "FAILED" ? "b-warn" : "b-neutral"}`}>{label(j.status).toLowerCase()}</span> },
        { key: "o", header: "Result", wrap: true, render: (j) => <span className="xs">{webCode(j.outcome)}</span> },
        { key: "e", header: "New evidence", hideOnMobile: true, render: (j) => String(typeof j.stats["inserted"] === "number" ? j.stats["inserted"] : "") },
        { key: "x", header: "", render: (j) => <div className="row nowrap">
          <Button onClick={() => setOpen(open === j.id ? null : j.id)} aria-label={`Details of the crawl requested ${when(j.createdAt)}`}>Details</Button>
          {j.status === "FAILED" && <Button disabled={act.isPending} onClick={() => act.mutate({ jobId: j.id, action: "retry" })}>Retry now</Button>}
          {(j.status === "PENDING" || j.status === "FAILED") && <Button disabled={act.isPending} onClick={() => act.mutate({ jobId: j.id, action: "cancel" })} aria-label="Cancel crawl">Cancel</Button>}
          {["DEAD_LETTER", "COMPLETED", "CANCELLED"].includes(j.status) && <Button disabled={act.isPending} onClick={() => act.mutate({ jobId: j.id, action: "replay", idempotencyKey: newIdempotencyKey() })} aria-label="Replay crawl">Replay</Button>}
        </div> },
      ]} />}
      {open && <JobDetail key={open} jobId={open} onClose={() => setOpen(null)} />}
    </div>
  );
}

function SourcePanel({ row, browserAvailable, onClose }: { row: WebSourceRowT; browserAvailable: boolean; onClose: () => void }) {
  const det = useWebSource(row.id), ins = useIntegrationInstances(), integ = useIntegrationAction(), crawl = useWebCrawl(), resume = useWebResume();
  const [tab, setTab] = useState<"overview" | "rules" | "jobs">("overview"), [resumeOpen, setResumeOpen] = useState(false), [resumeNote, setResumeNote] = useState(""), key = useRef(newIdempotencyKey());
  const inst = ins.data?.instances.find((i) => i.id === row.id) ?? null;
  const d = det.data, approved = d?.versions.find((v) => v.status === "APPROVED") ?? null, hold = d?.state?.hold ?? row.hold;
  // every unfinished step shows its own action (the test, the terms and the rules are independent); only "Turn on" waits for the others, and the server enforces that too
  const lt = d?.source.lastTest ?? row.lastTest, terms = d?.terms ?? row.terms, testDone = row.adminState === "ENABLED" /* enabling already required a passed test */ || inst?.lastTest.ok === true || lt?.ok === true;
  const toTerms = () => { setTab("overview"); setTimeout(() => document.getElementById("wi-terms-h")?.focus(), 0); }, prereqs = testDone && row.licenceApproved && !!row.approvedVersion, why = testCheckText(lt);
  // Phase 2.1: the terms come first. TWINS contacts the website (test, preview, crawl) only once they are approved with the reviewed text on record; the server refuses otherwise.
  const fetchOk = terms.fetchAllowed;
  const steps = [
    { id: "terms", text: "Website terms approved by an administrator", done: row.licenceApproved, action: <Button onClick={toTerms}>{terms.status === "PENDING" && terms.matchesCurrent ? "Decide the terms review" : "Review the terms"}</Button> },
    { id: "test", text: "Connection test", done: testDone, action: <div className="grid"><div><Button disabled={integ.isPending || !fetchOk} onClick={() => integ.mutate({ id: row.id, action: "test" })}>Test connection</Button>{!fetchOk && <span className="xs muted"> after the terms are approved</span>}</div>{why && lt?.ok === false && <p className="xs m-0" data-testid="web-test-why">{why}</p>}</div> },
    { id: "rules", text: "Extraction rules approved", done: !!row.approvedVersion, action: <Button onClick={() => setTab("rules")}>Open the rules</Button> },
    { id: "on", text: "Connection on", done: row.adminState === "ENABLED", action: <span className="cluster"><Button disabled={integ.isPending || !prereqs} onClick={() => integ.mutate({ id: row.id, action: "enable" })}>Turn on</Button>{!prereqs && <span className="xs muted">after the steps above</span>}</span> },
  ];
  const next = steps.find((s) => !s.done), ready = !next && hold === "NONE" && !row.disconnected, h = d?.health;
  return (
    <Section id="wi-s" title={row.name} aside={<Button onClick={onClose}>Close{" "}<span className="sr">{row.name}</span></Button>}>
      <div className="grid" data-testid="web-source">
        <p className="small">{host(row.startUrl)} · allowed: {row.allowedDomains.join(", ")} · every {row.frequencyMinutes} minutes</p>
        {hold !== "NONE" && <Banner tone="warn" label="ON HOLD"><span data-testid="web-hold">{webCode(hold)}{d?.state?.holdDetail ? ` (${webCode(d.state.holdDetail)})` : ""}. Scheduled crawls are stopped. The approved rules were not changed.</span> <Button onClick={() => setResumeOpen(true)}>Resume after review</Button></Banner>}
        {(integ.isError || crawl.isError || resume.isError) && <ErrorLine e={integ.error ?? crawl.error ?? resume.error} />}
        {crawl.data && <p role="status" className="small" data-testid="web-crawl-done">{crawl.data.created ? "Crawl queued: it runs in the worker; its result appears under Crawls." : crawl.data.reason === "OPEN_JOB" ? "A crawl for this source is already waiting or running." : "Already requested."}</p>}
        {next && <div className="grid" data-testid="web-setup"><p className="small"><b>Before it can run:</b></p>
          <ol className="small m-0">{steps.map((s) => <li key={s.id} data-done={s.done}>{s.done ? "✓ " : ""}{s.text}{!s.done ? <div className="mt-1">{s.action}</div> : null}</li>)}</ol></div>}
        <div className="hub-tabs" role="tablist" aria-label={`${row.name} sections`}>{(["overview", "rules", "jobs"] as const).map((t) => <button key={t} type="button" role="tab" aria-selected={tab === t} aria-controls="wi-panel" id={`wi-tab-${t}`} onClick={() => setTab(t)}>{t === "overview" ? "Overview" : t === "rules" ? "Rules" : "Crawls"}</button>)}</div>
        <div id="wi-panel" role="tabpanel" aria-labelledby={`wi-tab-${tab}`} className="grid">
          <DataRegion state={deriveState({ loading: det.isLoading, error: det.error, hasData: !!d, empty: false, privateRoute: true })} what="source" onRetry={() => void det.refetch()}>
            {d && tab === "overview" && <div className="grid" data-testid="web-overview">
              <TermsCard sourceId={row.id} terms={d.terms} />
              {/* Phase 3: how the agents weigh what this source collects (decided by the site's domain, never by a setting) */}
              <p className="xs m-0" data-testid="web-evidence-class">{(d.source.evidenceClass ?? row.evidenceClass) === "OFFICIAL"
                ? <>Evidence class: <b>official source</b> (an issuer, regulator or exchange domain). The agents treat its items as primary records: a high-impact item can add caution, never support a trade; TWINS never infers sentiment.</>
                : <>Evidence class: <b>unverified</b>. The agents see its items as context only: they never support, caution or stop a trade.</>}</p>
              {h && <dl className="kv stack"><dt>New evidence (30 days)</dt><dd>{h.evidenceNew}</dd><dt>Successful crawls</dt><dd>{h.successRate === null ? "no crawl yet" : `${n0(h.successRate * 100)}%`}</dd><dt>Last collected</dt><dd>{when(d.state?.lastSuccessAt)}</dd><dt>Next crawl</dt><dd>{ready ? when(d.state?.nextDueAt) : "not scheduled"}</dd></dl>}
              {ready && <div><Button variant="primary" disabled={crawl.isPending} onClick={() => crawl.mutate({ sourceId: row.id, idempotencyKey: key.current }, { onSuccess: () => { key.current = newIdempotencyKey(); setTab("jobs"); } })}>Crawl now</Button></div>}
              {h && <Explain summary="Health details"><dl className="kv stack"><dt>Requests / pages / data</dt><dd>{h.requests} / {h.pagesFetched} / {n0(h.bytes / 1024)} KB</dd><dt>Average duration</dt><dd>{h.avgDurationMs === null ? "–" : `${n0(h.avgDurationMs / 1000)} s (95th percentile ${n0((h.p95DurationMs ?? 0) / 1000)} s)`}</dd><dt>Problems (30 days)</dt><dd>{h.reasons.length ? h.reasons.map((r) => `${webCode(r.reason)} ×${r.n}`).join(" · ") : "none"}</dd><dt>Evidence by day</dt><dd>{h.perDay.filter((x) => x.evidence + x.failed > 0).map((x) => `${x.day}: ${x.evidence}${x.failed ? ` (${x.failed} failed)` : ""}`).join(" · ") || "none"}</dd></dl></Explain>}
            </div>}
            {d && tab === "rules" && <div className="grid"><Versions sourceId={row.id} versions={d.versions} secondAdminRequired={d.secondAdminRequired} /><RuleEditor key={approved?.id ?? "new"} sourceId={row.id} start={row.startUrl ?? ""} initial={approved?.rules ?? d.defaults} basedOn={approved?.version ?? null} browserAvailable={browserAvailable} fetchAllowed={d.terms.fetchAllowed} onSaved={() => void det.refetch()} /></div>}
            {d && tab === "jobs" && <Jobs jobs={d.jobs} />}
          </DataRegion>
        </div>
      </div>
      <Dialog open={resumeOpen} onClose={() => setResumeOpen(false)} title={`Resume ${row.name}`} actions={<Button variant="primary" disabled={resume.isPending || resumeNote.trim().length < 10} onClick={() => resume.mutate({ sourceId: row.id, note: resumeNote.trim() }, { onSuccess: () => setResumeOpen(false) })}>Resume</Button>}>
        <p>Resume only after you have checked the site. A site that refused, challenged or disallowed TWINS must not be crawled again unless that has changed; for a site that changed shape, approving new rules is usually the right fix.</p>
        <Field id="wi-resume-note" label="What you checked (required, at least 10 characters)" value={resumeNote} maxLength={500} onChange={(e) => setResumeNote(e.target.value)} />
      </Dialog>
    </Section>
  );
}

export function WebIntelligence() {
  const src = useWebSources(), create = useCreateIntegration();
  const [sel, setSel] = useState<string | null>(null), [adding, setAdding] = useState(false), [v, setV] = useState({ name: "", start: "", domains: "", freq: "60" });
  const sources = useMemo(() => src.data?.sources ?? [], [src.data]), row = sources.find((s) => s.id === sel) ?? null, q = src.data?.queue;
  const add = () => create.mutate({ providerId: "web-crawler", name: v.name.trim(), config: { start_url: v.start.trim(), allowed_domains: v.domains.trim() || host(v.start.trim()), frequency_minutes: Number(v.freq) } }, { onSuccess: (r) => { setAdding(false); setSel(r.instance.id); void src.refetch(); } });
  return (
    <Section id="wi" title="Web intelligence" aside={<LoadedAt updatedAt={src.dataUpdatedAt} />}>
      <div className="grid" data-testid="web-intel">
        <Brief>Collect headlines from public websites with TWINS&apos;s own crawler. Only the domains you allow are contacted, robots.txt is always respected, and nothing behind a login or a CAPTCHA is ever fetched.</Brief>
        <Explain summary="How it works">
          <ol className="small m-0"><li>Add a website: its start page and the domains the crawler may contact.</li><li>Name the website&apos;s terms page and request a review; an administrator reads the terms and approves them for this connection. If the connection later points at another website, the approval is withdrawn.</li><li>Write extraction rules, preview them on the live site, save them as a version, and approve it.</li><li>Turn the connection on. Crawls run on its schedule in the worker, or when you press Crawl now.</li></ol>
          <p className="small">Every article goes into the same evidence ledger as the news feeds, with its address, publication time (never guessed), fetch time, content hash and rule version. If the site changes shape, the source is held for review: approved rules are never changed by TWINS. Prefer a site&apos;s RSS feed or official API when it has one.</p>
          {src.data && <p className="xs muted">Engine {src.data.engine.extractorVersion} · plain HTTP available · browser rendering {src.data.engine.browserAvailable ? "available" : "not installed on this server"}.</p>}
        </Explain>
        {q && <p className="small" data-testid="web-queue">Crawl queue: {q.byStatus["PENDING"] ?? 0} waiting · {q.processing} running · {q.byStatus["FAILED"] ?? 0} retrying · {q.deadLetters} failed for good{q.oldestDueSeconds !== null ? ` · oldest waiting ${n0(q.oldestDueSeconds / 60)} min` : ""}</p>}
        <DataRegion state={deriveState({ loading: src.isLoading, error: src.error, hasData: !!src.data, empty: sources.length === 0, privateRoute: true })} what="websites" emptyHint="No website yet." onRetry={() => void src.refetch()}>
          <DataTable caption="Websites" rows={sources} rowKey={(s) => s.id} selectedKey={sel ?? undefined} columns={[
            { key: "n", header: "Website", wrap: true, render: (s) => <><b>{s.name}</b><span className="xs muted"> · {host(s.startUrl)}</span></> },
            { key: "s", header: "Status", render: (s) => { const x = webStatus(s); return <span className={`badge ${x.cls}`} data-testid={`web-status-${s.id}`}>{x.text}</span>; } },
            { key: "l", header: "Last collected", hideOnMobile: true, render: (s) => <span className="xs">{when(s.lastSuccessAt)}</span> },
            { key: "x", header: "", render: (s) => <Button onClick={() => setSel(s.id)} aria-label={`Open ${s.name}`}>Open</Button> },
          ]} />
        </DataRegion>
        <div><Button variant="primary" onClick={() => { create.reset(); setV({ name: "", start: "", domains: "", freq: "60" }); setAdding(true); }}>Add a website</Button></div>
        {row && <SourcePanel key={row.id} row={row} browserAvailable={src.data?.engine.browserAvailable ?? false} onClose={() => setSel(null)} />}
      </div>
      <Dialog open={adding} onClose={() => { if (!create.isPending) setAdding(false); }} title="Add a website" actions={<Button variant="primary" disabled={create.isPending || !v.name.trim() || !v.start.trim()} aria-busy={create.isPending} onClick={add}>Add</Button>}>
        <p>Give its start page and the domains the crawler may contact. Testing the connection reads the site&apos;s robots.txt and start page once, and a rules preview reads up to 10 pages; crawling starts only after an administrator has approved the website&apos;s terms and your extraction rules, and you turn the connection on.</p>
        <Field id="wa-name" label="Name" value={v.name} maxLength={80} onChange={(e) => setV({ ...v, name: e.target.value })} />
        <Field id="wa-start" label="Start page (https)" value={v.start} maxLength={300} onChange={(e) => setV({ ...v, start: e.target.value })} />
        <Field id="wa-domains" label="Allowed domains (comma-separated)" value={v.domains} maxLength={300} hint="Leave empty to allow only the start page's own host." onChange={(e) => setV({ ...v, domains: e.target.value })} />
        <Field id="wa-freq" label="Crawl every (minutes, at least 30)" value={v.freq} maxLength={4} inputMode="numeric" onChange={(e) => setV({ ...v, freq: e.target.value })} />
        {create.isError && <ErrorLine e={create.error} />}
      </Dialog>
    </Section>
  );
}
