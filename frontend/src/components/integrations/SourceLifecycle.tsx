"use client";
/**
 * A news-feed or website connection's LIFECYCLE as the server derived it (state, reason, next permitted action, each stage on its own). The screen only RENDERS the server's codes in plain words:
 * it decides nothing, and it never upgrades a stage (data seen by a test is not data received; verified is not approved; approved is not active).
 */
import { useState } from "react";
import type { SourceLifecycleT } from "@/api/newsTypes";
import { formatIst } from "@/lib/format";
import { Banner, Button, Field } from "@/ui/primitives";

export const SOURCE_STATE_TEXT: Record<SourceLifecycleT["state"], { label: string; cls: string }> = {
  NOT_CONFIGURED: { label: "Setup not finished", cls: "b-neutral" }, CONFIGURED: { label: "Not tested yet", cls: "b-neutral" }, CONNECTION_FAILED: { label: "Needs attention", cls: "b-warn" },
  TEST_PASSED: { label: "Connected", cls: "b-neutral" }, WAITING_FOR_DATA: { label: "Waiting for data", cls: "b-warn" }, VERIFIED: { label: "Verified", cls: "b-ok" },
  WAITING_FOR_LICENCE_APPROVAL: { label: "Waiting for approval", cls: "b-warn" }, ACTIVE: { label: "Active", cls: "b-ok" }, PAUSED: { label: "Paused", cls: "b-neutral" },
  BLOCKED: { label: "Blocked by provider", cls: "b-na" }, DISCONNECTED: { label: "Disconnected", cls: "b-na" },
};
const RESPONSE_TEXT: Record<string, string> = {
  FEED_OK: "a feed with entries", FEED_EMPTY: "a feed with no entries", NOT_MODIFIED: "not modified since the last collection (304)", NOT_A_FEED: "a web page or other text, not an RSS or Atom feed",
  FEED_UNSAFE_CONSTRUCT: "a feed with XML constructs TWINS refuses", FEED_TOO_LARGE: "a document larger than TWINS reads", REDIRECTED: "a redirect (never followed)", HTTP_REFUSED: "a refusal",
  RATE_LIMITED: "a rate limit", SERVER_ERROR: "a server error", HTTP_ERROR: "an error status", ADDRESS_REFUSED: "nothing: the address was refused before any request", NETWORK_ERROR: "nothing: the network request failed", TIMEOUT: "nothing within the time limit",
};
const n = (v: number | null | undefined): string => (v === null || v === undefined ? "?" : String(v));
/** One sentence saying why the connection is in its state, from the server's reason code and facts. */
export function sourceReasonText(lc: SourceLifecycleT): string {
  const t = lc.test, d = lc.stages.data, c = lc.collection, r = lc.reason;
  if (r.startsWith("ACCESS_")) return `Blocked: ${lc.access.note || r.slice(7).replaceAll("_", " ").toLowerCase()}`;
  if (r.startsWith("LICENCE_NOT_PERMITTED") || r === "LICENCE_LICENCE_REQUIRED") return "Blocked: no licence is available for this source.";
  if (r.startsWith("PROVIDER_HTTP_REFUSED")) return `The publisher refuses TWINS${r.match(/_(\d{3})$/) ? ` (HTTP ${r.slice(-3)})` : ""}. TWINS never works around a refusal.`;
  if (r.startsWith("PROVIDER_")) return `The website refuses TWINS (${r.slice(9).replaceAll("_", " ").toLowerCase()}). TWINS never works around it.`;
  if (r.startsWith("LAST_COLLECTION_")) return `The last collection failed: the publisher answered ${RESPONSE_TEXT[c.lastResponseClass ?? ""] ?? r.slice(16).replaceAll("_", " ").toLowerCase()}${c.lastHttpStatus ? ` (HTTP ${c.lastHttpStatus})` : ""}.`;
  const T: Record<string, string> = {
    DISCONNECTED: "You disconnected this connection. Its history is kept.", SETTINGS_INCOMPLETE: "A required setting is missing.", NOT_TESTED: "The connection has not been tested yet.",
    REDIRECT_TO_OTHER_HOST: `The address redirects to ${t?.redirectHost ?? "another website"}, which is not this source's website. TWINS never follows a redirect.`,
    FEED_MOVED: `The feed has moved to ${t?.redirectHost ?? "a new address"} on the source's own website. TWINS never follows a redirect: save the new address.`,
    NOT_A_FEED: "The address answered with a web page (or other text), not an RSS or Atom feed. It may be an index page that lists the feeds.",
    FEED_UNSAFE_CONSTRUCT: "The feed contains XML constructs TWINS refuses for safety (DOCTYPE or ENTITY declarations).", HTTP_ERROR: `The publisher answered with an error status${t?.http ? ` (${t.http})` : ""}.`,
    ADDRESS_REFUSED: "The address is not allowed for this source (https on the source's own host, never a private address).", RATE_LIMITED: "The publisher rate-limited TWINS.", SERVER_ERROR: "The publisher's server failed.",
    NETWORK_ERROR: "The publisher could not be reached.", TIMEOUT: "The publisher did not answer in time.",
    DATA_NOT_MEASURED: "The last test passed but did not count the feed's entries. Run the test again to see them.",
    FEED_EMPTY: "The feed answered correctly but lists no entries, so there is nothing to collect yet.",
    TIMES_WITHOUT_ZONE: `The feed answered with ${n(d?.items)} entries, but ${n(d?.noZone)} have a publication time with no time zone. TWINS never guesses a zone, so none can be accepted as evidence yet.`,
    NO_USABLE_ENTRIES: `The feed listed ${n(d?.items)} entries; none could be accepted as evidence (${n(d?.noTime)} without a time, ${n(d?.badTime)} with an unreadable or future time; others link outside the source's website).`,
    LICENCE_NOT_REQUESTED: "The feed is verified, but its licence is not approved, so it cannot be turned on.", LICENCE_PENDING: "Licence approval requested; an administrator has not decided yet.",
    LICENCE_REJECTED: "An administrator rejected the licence request.", LICENCE_REVOKED: "The licence approval was revoked.",
    TERMS_NOT_REQUESTED: "TWINS contacts a website only after an administrator approves its terms (with the text they reviewed). Nothing has been fetched.", TERMS_PENDING: "The website's terms review is waiting for an administrator. Nothing has been fetched.",
    TERMS_REJECTED: "An administrator rejected the website's terms request.", TERMS_REVOKED: "The website's terms approval was revoked.",
    RULES_NOT_APPROVED: "The website is reachable, but no approved extraction rules exist for it yet.", READY_TO_TURN_ON: "Verified and approved. It is not turned on.", TURNED_OFF: "Verified and approved, but turned off.",
    NO_COLLECTION_YET: "Turned on. No collection has stored any evidence yet.", DATA_RECEIVED: `Turned on. Evidence was last stored ${c.lastDataAt ? formatIst(c.lastDataAt) : "earlier"}.`,
  };
  return T[r] ?? r.replaceAll("_", " ").toLowerCase();
}
export const NEXT_TEXT: Record<SourceLifecycleT["next"], string> = {
  COMPLETE_SETTINGS: "Complete the connection's settings.", RUN_TEST: "Run the connection test.", FIX_ADDRESS: "Correct the address: use the feed file itself, on the source's own website.",
  RETRY_LATER: "Try again later. TWINS respects the publisher's limits and never retries around them.", WAIT_FOR_PUBLISHER: "Nothing to do now. Test again once the publisher lists entries.",
  REQUEST_APPROVAL_WITH_TIME_ZONE: "Request licence approval and declare the time format and zone the publisher documents. An administrator approves both; TWINS never guesses.",
  REQUEST_APPROVAL: "Request licence approval. An administrator reviews the publisher's terms and decides.", WAIT_FOR_ADMIN: "Wait for an administrator's decision.",
  REQUEST_APPROVAL_AGAIN: "Address the reason, then request approval again.", REQUEST_TERMS_REVIEW: "Request a review of the website's terms (Advanced → Web intelligence).",
  WAIT_FOR_RULES_APPROVAL: "Wait for an administrator to approve the extraction rules (Advanced → Web intelligence).", TURN_ON: "Turn it on.", COLLECT: "Collect now, in News & research sources.",
  OBTAIN_PERMISSION: "Outside TWINS: obtain the publisher's written permission (or its access). TWINS will not collect until the source register records it.", NONE: "Nothing is needed.", RECONNECT: "Reconnect it to use it again.",
};
const yes = (v: boolean | null, y: string, no: string, unknown = "not measured"): string => (v === null ? unknown : v ? y : no);
const APPROVAL_TEXT: Record<SourceLifecycleT["stages"]["approval"], string> = { NOT_REQUIRED: "not required", NOT_REQUESTED: "required, not requested", PENDING: "requested, waiting for an administrator", APPROVED: "approved", REJECTED: "rejected", REVOKED: "revoked", NOT_AVAILABLE: "not possible (see why above)" };

export function SourceLifecycleBadge({ lc }: { lc: SourceLifecycleT }) { const s = SOURCE_STATE_TEXT[lc.state]; return <span className={`badge ${s.cls}`} data-testid="source-state">{s.label}</span>; }

/** The full panel: state, why, each stage, what the last test and collection saw, and the next permitted action (with the approval request where it is the next step). */
export function SourceLifecyclePanel({ lc, onRequestApproval, busy = false }: { lc: SourceLifecycleT; onRequestApproval?: (dates?: { format: string; utcOffset: string }) => void; busy?: boolean }) {
  const s = lc.stages, t = lc.test, c = lc.collection, [fmt, setFmt] = useState("DD MMM YYYY HH:mm:ss"), [off, setOff] = useState("+05:30");
  const tone = lc.state === "BLOCKED" || lc.state === "CONNECTION_FAILED" || lc.state === "WAITING_FOR_DATA" ? "warn" : "info";
  return (
    <div className="grid" data-testid="source-lifecycle" data-state={lc.state}>
      <Banner tone={tone} label={SOURCE_STATE_TEXT[lc.state].label.toUpperCase()}><span data-testid="source-reason">{sourceReasonText(lc)}</span></Banner>
      <dl className="kv stack" data-testid="source-stages">
        <dt>Settings</dt><dd>{s.configured ? "complete" : "incomplete"}</dd>
        <dt>Reached the publisher</dt><dd data-testid="stage-reached">{yes(s.reached, "yes", "no", lc.test ? "not contacted" : "not tested")}{t ? <span className="xs muted"> · last test {formatIst(t.at)}{t.http ? ` · HTTP ${t.http}` : ""}{t.check ? ` · answered ${RESPONSE_TEXT[t.check] ?? t.check}` : ""}{t.redirectHost ? ` · to ${t.redirectHost}` : ""}</span> : null}</dd>
        <dt>Authentication</dt><dd data-testid="stage-auth">not required: a public source has no sign-in</dd>
        <dt>Data in the test</dt><dd data-testid="stage-data">{s.data ? `${n(s.data.items)} entries listed · ${n(s.data.usable)} acceptable as evidence${s.data.noZone ? ` · ${s.data.noZone} without a time zone` : ""}${s.data.noTime ? ` · ${s.data.noTime} without a time` : ""}${s.data.badTime ? ` · ${s.data.badTime} unreadable or future` : ""}` : "not measured"}</dd>
        <dt>Verified</dt><dd data-testid="stage-verified">{yes(s.verified, "yes", "no")}</dd>
        <dt>Administrator approval</dt><dd data-testid="stage-approval">{APPROVAL_TEXT[s.approval]}</dd>
        <dt>Turned on</dt><dd data-testid="stage-active">{s.active ? "yes" : "no"}</dd>
        <dt>Data received</dt><dd data-testid="stage-received">{s.dataReceived && c.lastDataAt ? `yes, evidence last stored ${formatIst(c.lastDataAt)}` : "no evidence stored yet"}{c.lastAt ? <span className="xs muted"> · last collection {formatIst(c.lastAt)}: {c.lastStatus?.toLowerCase()}{c.lastHttpStatus ? `, HTTP ${c.lastHttpStatus}` : ""}{c.lastResponseClass ? `, ${RESPONSE_TEXT[c.lastResponseClass] ?? c.lastResponseClass}` : ""}{c.lastInserted !== null ? `, ${c.lastInserted} new` : ""}{c.lastRejected ? `, ${c.lastRejected} rejected` : ""}</span> : null}</dd>
      </dl>
      <p className="small" data-testid="source-next"><b>Next:</b> {NEXT_TEXT[lc.next]}</p>
      {onRequestApproval && lc.next === "REQUEST_APPROVAL" && <div><Button disabled={busy} onClick={() => onRequestApproval()}>Request licence approval</Button></div>}
      {onRequestApproval && lc.next === "REQUEST_APPROVAL_WITH_TIME_ZONE" && (
        <form className="grid" data-testid="declare-zone" onSubmit={(e) => { e.preventDefault(); onRequestApproval({ format: fmt.trim(), utcOffset: off.trim() }); }}>
          <Field id="dz-f" label="The publisher's time format" value={fmt} maxLength={40} hint="Tokens: D DD M MM MMM MMMM YYYY H HH h hh mm ss A, with spaces or : - / , . (e.g. DD MMM YYYY HH:mm:ss)" onChange={(e) => setFmt(e.target.value)} />
          <Field id="dz-o" label="The fixed UTC offset the publisher documents" value={off} maxLength={6} hint="For example +05:30 (India). Declare only what the publisher states." onChange={(e) => setOff(e.target.value)} />
          <div><Button type="submit" disabled={busy}>Request approval with this time zone</Button></div>
        </form>
      )}
    </div>
  );
}
