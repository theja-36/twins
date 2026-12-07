"use client";
/**
 * ADMIN · Signals sent (paths /opportunities and its old address /admin/distribution). Since 5 Dec 2026 signals scoring 75 or more reach traders automatically, so the landing page
 * answers "what was sent, what was held back, and why" (the distribution record, Rules.tsx `Distribution`), and keeps the review queue (anchor #review) as an OPTIONAL manual release
 * for candidates held below the threshold, with Approve and Reject on each row. An administrator who is not the market feed owner gets 404 from the queue: the queue is then hidden with a
 * plain note, never shown as "0". Below it, the recent reviews (folded) and four cards, each opening its OWN page (?s=<section>):
 *  - candidates: every candidate with its state, filtered by source and state, each opening /opportunities/[id];
 *  - scan: "Scan now" and the latest scans;
 *  - ideas: the administrator's own idea (a form) and the ideas already submitted;
 *  - auto: the auto-release rule (read by any administrator, changed only by the platform owner, with the version shown).
 * Laid out as report pages (T2 rebuild): a tab strip (queue, candidates, scan, ideas, auto-release), a summary band, filter bars above report tables; the queue is a report table
 * with Approve and Reject on each row. Every page opens with a row of key figures counted from what the page already reads (the queue, the candidates, the scans, the auto-release rule); a figure that cannot be read
 * shows "—" with the reason. Every card says in one sentence what it is for.
 * Writes: the review (useReviewCandidate), the scan request (useScanNow), the idea (useSubmitAdminIdea) and the auto-release rule (useApproveAutoRelease, with expectedVersion). Each is
 * confirmed in a dialog that says what will happen; every rule is the server's and its refusal is shown in plain words. Nothing is sized or summed here. Paper only.
 */
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useState, type ReactNode } from "react";
import { Radar, RefreshCw } from "lucide-react";
import { useQueryClient } from "@tanstack/react-query";
import type { CandidateView, PublicUser } from "@twins/api-contracts";
import { useReviewCandidate, useReviewQueue, type ReviewCandidateT } from "@/api/adminReviewHooks";
import { useSubmitAdminIdea, type AdminIdeaAnswerT, type AdminIdeaBodyT } from "@/api/adminIdeaHooks";
import { useScanNow, type ScanRequestT } from "@/api/scanHooks";
import { useApproveAutoRelease, useAutoRelease } from "@/api/autoRulesHooks";
import { AUTO_RELEASE_DEFAULT_MIN_SCORE, SUGGESTED_MIN_STRENGTH } from "@/api/autoRulesTypes";
import { useAccountProfile, useCandidates, useScans } from "@/api/hooks";
import { ApiError } from "@/state/dataState";
import { formatIst, formatPrice } from "@/lib/format";
import { Badge, Button, Card, Chips, Dialog, Empty, Freshness, KeyValue, Notice, Region, SelectField, SideTag, Switch, Table, TextArea, TextField, type Tone } from "@/design/ui";
import { AreaTabs, ConsolePage, Fig, FilterBar, Report, Rows, StatusLine, Summary } from "./console";
import { DecisionArt, SignalArt } from "@/design/art";
import { Distribution } from "./Rules";
import { SOURCE, mayOpenDetail, words } from "../shared/parts";

/* ── shared with the candidate page ───────────────────────────────────────── */

/** A candidate's lifecycle state in plain words. */
export const CANDIDATE_STATE: Record<string, { text: string; tone: Tone }> = {
  NEW: { text: "New", tone: "info" }, IN_RESEARCH: { text: "In research", tone: "info" }, READY_FOR_DECISION: { text: "Ready for decision", tone: "warn" }, EXPIRED: { text: "Expired", tone: "off" },
  WITHDRAWN: { text: "Withdrawn", tone: "off" }, INVALIDATED: { text: "Invalidated", tone: "bad" }, SUPERSEDED: { text: "Replaced", tone: "off" },
};
export const CandidateState = ({ state }: { state: string }) => { const s = CANDIDATE_STATE[state]; return <Badge tone={s?.tone ?? "off"}>{s?.text ?? words(state)}</Badge>; };
const SOURCE_LONG: Record<string, string> = { TELEGRAM: "From Telegram", INDEPENDENT: "Found by the scanner", ADMIN_IDEA: "Administrator's idea" };
export const sourceText = (s: string): string => SOURCE_LONG[s] ?? SOURCE[s] ?? words(s);
const px = (v: number | null | undefined): string => (v === null || v === undefined ? "—" : formatPrice(String(v)));
/** The entry as the server gave it: one price, or low – high. Display only. */
export const entryText = (lo: number | null, hi: number | null): string => (lo === null && hi === null ? "—" : lo !== null && hi !== null && lo !== hi ? `${px(lo)} – ${px(hi)}` : px(lo ?? hi));
export const targetsText = (t: number[]): string => (t.length ? t.map((x) => px(x)).join(" · ") : "—");
export const isNoQueue = (e: unknown): boolean => e instanceof ApiError && e.status === 404;
/** Why a key figure has no value: still loading, or it could not be read. */
const missing = (q: { isLoading: boolean }, none = "Could not be read"): string => (q.isLoading ? "Loading…" : none);
const count = <T,>(rows: T[] | null | undefined, keep: (r: T) => boolean = () => true): string | null => (rows ? String(rows.filter(keep).length) : null);
const HOUR_MS = 3_600_000;
/** Still valid, and its validity ends within the next hour (server timestamps compared for counting only). */
const endsSoon = (iso: string, now: number): boolean => { const t = Date.parse(iso); return t > now && t - now <= HOUR_MS; };
/** A scan's result in plain words. */
const SCAN_TEXT: Record<string, string> = { COMPLETED: "Finished", SUCCEEDED: "Finished", RUNNING: "Running", STARTED: "Running", FAILED: "Failed", SKIPPED: "Skipped" };
const scanText = (s: string): string => SCAN_TEXT[s] ?? words(s);

/** A server refusal in plain words: the known reason codes first, then the error code, then the server's own message. */
const REASON: Record<string, string> = {
  ALREADY_REVIEWED: "This candidate already has a review, and a review is final.",
  CANDIDATE_NOT_ACTIVE: "This candidate is no longer waiting for a decision: it expired, ended or was replaced.",
  safety_refused: "The platform's safety state refuses this right now (the kill switch or an intake control is on). Nothing was changed.",
  no_licensed_market_feed_for_this_account: "Market data is licensed to another administrator, so only that administrator can do this.",
  no_feed_owner: "No market feed owner is set on this server, so nobody can scan by hand.",
  scan_queue_unavailable: "The scanner's queue is not reachable. Nothing was requested.",
  scanner_not_running: "The scanner is not running, so nothing was requested.",
  audit_unavailable: "The request could not be recorded in the audit log, so nothing was requested.",
  concurrent_change: "The rule changed since you opened this page. Nothing was written; the latest rule is now shown.",
};
const CODE: Record<string, string> = {
  FORBIDDEN: "You are not permitted to do this.", NOT_FOUND: "This candidate was not found.", CSRF: "Your session check expired. Reload the page and try again.",
  RATE_LIMITED: "Too many requests. Wait a moment and try again.", UNAUTHENTICATED: "Your session has ended. Sign in again.", DEPENDENCY_UNAVAILABLE: "A service this needs is not reachable. Nothing was changed.",
};
export function refusal(e: unknown, field?: (r: string) => string | null): string {
  if (!(e instanceof ApiError)) return "The request could not be completed. Reload to see the current state.";
  const known = e.reasons.map((r) => REASON[r] ?? field?.(r) ?? null).filter((x): x is string => !!x), other = e.reasons.filter((r) => !REASON[r] && !field?.(r));
  if (known.length) return `${known.join(" ")}${other.length ? ` Other checks that failed: ${other.map((r) => words(r.replace(/[:]/g, "_").toUpperCase()).toLowerCase()).join("; ")}.` : ""}`;
  const base = CODE[e.code] ?? (e.status === 429 ? CODE["RATE_LIMITED"] : e.status === 401 ? CODE["UNAUTHENTICATED"] : null);
  const msg = e.message ? `${e.message.charAt(0).toUpperCase()}${e.message.slice(1)}.` : "The request was refused.";
  return base ?? (e.reasons.length ? `${msg} (${e.reasons.join(", ")})` : msg);
}

/** Approve or reject one candidate before distribution, after a dialog that says what will happen. A rejection needs a reason (5 to 300 characters); an approval may carry one (3 to 300). */
export function ReviewButtons({ c, label, onDone, size, release }: { c: { candidateId: string; underlying: string; side: "BUY" | "SELL" }; label: string; onDone?: (note: string) => void; size?: "sm"; release?: boolean }) {
  /** `release`: the row is HELD BACK by the automatic release, so approving it is "Release anyway" (the same final APPROVED review, behind the same confirmation). */
  const yes = release ? "Release anyway" : "Approve";
  const rv = useReviewCandidate(), [dlg, setDlg] = useState<"APPROVED" | "REJECTED" | null>(null), [reason, setReason] = useState("");
  const r = reason.trim(), ok = dlg === "REJECTED" ? r.length >= 5 && r.length <= 300 : r.length === 0 || (r.length >= 3 && r.length <= 300);
  const start = (d: "APPROVED" | "REJECTED") => { rv.reset(); setReason(""); setDlg(d); };
  const run = () => { if (!dlg) return; rv.mutate({ candidateId: c.candidateId, decision: dlg, ...(r ? { reason: r } : {}) }, { onSuccess: (a) => { setDlg(null); onDone?.(a.note); } }); };
  return (
    <>
      <div className="cs-review">
        <Button size={size} variant="danger" onClick={() => start("REJECTED")} disabled={rv.isPending} aria-label={`Reject ${label}`}>Reject</Button>
        <Button size={size} variant="approve" onClick={() => start("APPROVED")} disabled={rv.isPending} aria-label={`${yes} ${label}`}>{yes}</Button>
      </div>
      <Dialog open={!!dlg} title={dlg === "APPROVED" ? (release ? "Release this signal anyway?" : "Approve for distribution?") : "Reject this candidate?"} onClose={() => setDlg(null)}
        actions={<><Button onClick={() => setDlg(null)}>Back</Button><Button variant={dlg === "APPROVED" ? "approve" : "danger"} disabled={!ok || rv.isPending} onClick={run}>{rv.isPending ? "Saving…" : dlg === "APPROVED" ? yes : "Reject"}</Button></>}>
        <p>{dlg === "APPROVED"
          ? <><b>{label}</b> {release ? "was held back by the automatic release. Releasing it anyway offers it" : "will be offered"} to each trader whose own settings allow it. Their risk checks and their own yes or no still apply. Paper only: nothing is ordered.</>
          : <><b>{label}</b> will be withheld from every trader.</>} A review is final and cannot be changed later.</p>
        <TextArea id={`review-reason-${c.candidateId}`} label={dlg === "REJECTED" ? "Why? (5 to 300 characters)" : "Note (optional, 3 to 300 characters)"} rows={3} maxLength={300} value={reason} onChange={(e) => setReason(e.target.value)} />
        {rv.error && <p className="error-text" role="alert">{refusal(rv.error)}</p>}
      </Dialog>
    </>
  );
}

/* ── the screen ───────────────────────────────────────────────────────────── */

type S = "candidates" | "scan" | "ideas" | "auto";
const TITLE: Record<S, [string, string]> = {
  candidates: ["Candidates", "Every candidate TWINS is tracking, and where each one stands."],
  scan: ["Scan now", "Ask the scanner for one scan, and see the latest scans."],
  ideas: ["Your ideas", "Propose a trade of your own. It is checked like any other candidate."],
  auto: ["Auto-release", "Let strong signals reach traders without waiting for your review."],
};

export function ReviewScreen({ user, path }: { user: PublicUser; path: string }) { // path is /opportunities or /admin/distribution (same page)
  const sp = useSearchParams(), qc = useQueryClient(), s = sp?.get("s") as S | null;
  const refresh = () => { for (const k of [["admin-review-queue"], ["candidates"], ["scans"], ["auto-release"]]) void qc.invalidateQueries({ queryKey: k }); };
  const again = <Button onClick={refresh}><RefreshCw aria-hidden />Refresh</Button>;
  if (s && TITLE[s]) return (
    <ConsolePage path={path} title={TITLE[s][0]} purpose={TITLE[s][1]} meta={<Badge tone="info">Paper only</Badge>} actions={again} tabs={<ReviewTabs current={`/opportunities?s=${s}`} />}>
      {s === "candidates" ? <Candidates user={user} /> : s === "scan" ? <Scan user={user} /> : s === "ideas" ? <Ideas user={user} /> : <AutoRelease user={user} />}
    </ConsolePage>
  );
  return <Desk user={user} again={again} />;
}

/** The Review area's tab strip: the queue, then each of its own pages. */
function ReviewTabs({ current }: { current: string }) {
  const rq = useReviewQueue(), n = isNoQueue(rq.error) ? null : rq.data?.pending.length ?? null;
  return <AreaTabs label="Signals sent sections" current={current} items={[{ href: "/opportunities", label: "Sent and held back", count: n, ...(n ? { tone: "info" as Tone } : {}) }, ...(["candidates", "scan", "ideas", "auto"] as S[]).map((x) => ({ href: `/opportunities?s=${x}`, label: TITLE[x][0], testId: `hub-${x}` }))]} />;
}

/** The rule in force as one line: from the queue (0114), else the rule page's `effective`, else the saved version. */
type RuleInForce = { enabled: boolean; threshold: number; source: "OWNER_POLICY" | "PLATFORM_DEFAULT"; version: number | null };
const ruleInForce = (rq: ReturnType<typeof useReviewQueue>["data"], ar: ReturnType<typeof useAutoRelease>["data"]): RuleInForce | null => {
  const a = rq?.autoRelease; if (a) return { enabled: a.enabled, threshold: a.threshold, source: a.source, version: a.version };
  const e = ar?.effective; if (e) return { enabled: e.enabled, threshold: e.threshold, source: e.source, version: e.version };
  if (ar?.current) return { enabled: ar.current.enabled, threshold: ar.current.minStrength, source: "OWNER_POLICY", version: ar.current.version };
  return null;
};
export const ruleSourceText = (source: "OWNER_POLICY" | "PLATFORM_DEFAULT", version: number | null): string => (source === "PLATFORM_DEFAULT" ? "platform default" : `owner rule${version !== null ? `, version ${version}` : ""}`);
/** "Automatic release ON: score ≥ 75 (platform default)" */
export const ruleBannerText = (r: RuleInForce): string => (r.enabled ? `Automatic release ON: score ≥ ${r.threshold} (${ruleSourceText(r.source, r.version)})` : `Automatic release OFF: every signal waits for a release by hand (${ruleSourceText(r.source, r.version)})`);

function Desk({ user, again }: { user: PublicUser; again: ReactNode }) {
  const rq = useReviewQueue(), ar = useAutoRelease(), sc = useScans(10), noQueue = isNoQueue(rq.error), detail = mayOpenDetail(user.role, "/opportunities"), [done, setDone] = useState<string | null>(null), router = useRouter();
  const pend = noQueue ? null : rq.data?.pending ?? null, sent = noQueue ? null : rq.data ? rq.data.autoReleased ?? [] : null, now = Date.now(), held = count(pend), soon = count(pend, (c) => endsSoon(c.expiresAt, now));
  const qMiss = noQueue ? "Reviewed by the market feed owner" : missing(rq), last = sc.data?.scans[0], rule = ruleInForce(rq.data, ar.data), threshold = rule?.threshold ?? AUTO_RELEASE_DEFAULT_MIN_SCORE;
  return (
    <ConsolePage path="/opportunities" title="Signals sent" purpose={`Signals that score ${threshold} or more reach your traders by themselves. Here is what was sent, what was held back and why. Releasing a held signal by hand is optional. Paper trading only.`} meta={<Badge tone="info">Paper only</Badge>} actions={again} tabs={<ReviewTabs current="/opportunities" />}>
      <div data-testid="auto-release-banner">
        <StatusLine tone={rule ? (rule.enabled ? "ok" : "warn") : "off"} aside={<Link className="btn" data-size="sm" href="/opportunities?s=auto">The rule</Link>}>
          {rule ? ruleBannerText(rule) : rq.isLoading || ar.isLoading ? "Reading the automatic release rule…" : "The automatic release rule could not be read."}
        </StatusLine>
      </div>
      <Summary label="Signals at a glance">
        <Fig href="/opportunities#sent" label="Sent automatically" value={count(sent)} missing={qMiss} sub={sent && sent.length ? "the most recent releases" : "nothing sent yet"} tone="ok" testId="kpi-sent-auto" />
        <Fig href="/opportunities#review" label="Held back" value={held} missing={qMiss} sub={held === "0" ? "nothing is held" : "optional: release by hand"} tone="info" testId="kpi-review-waiting" />
        <Fig href="/opportunities#review" label="Held, ending within an hour" value={soon} missing={qMiss} sub="release before they expire, if you want" tone={soon && soon !== "0" ? "warn" : "off"} />
        <Fig href="/opportunities?s=scan" label="Latest scan" value={last ? formatIst(last.startedAt) : null} missing={sc.data ? "No scan has run yet" : missing(sc)}
          sub={last ? `${scanText(last.status)} · ${last.candidates} candidate${last.candidates === 1 ? "" : "s"}` : undefined} tone={last ? (SCAN_STATUS[last.status] ?? "off") : "off"} />
      </Summary>
      <Report id="sent" testId="sent-auto" title="Sent automatically" note="Signals the automatic release sent to traders without a review, newest first. Each trader's own settings, risk checks and yes or no still apply. A row opens the candidate."
        aside={sent ? <Badge tone={sent.length ? "ok" : "off"}>{sent.length}</Badge> : undefined}>
        {noQueue ? <div className="cs-pad"><Notice title="Not yours to see.">Market data is licensed to another administrator, so only that administrator sees what was sent.</Notice></div> :
          <Region q={rq} what="what was sent">{() => sent && <Table caption="Signals sent automatically" rows={sent} rowKey={(r) => `${r.candidateId}-${r.releasedAt}`} preview={null}
            onOpen={detail ? (r) => router.push(`/opportunities/${r.candidateId}`) : undefined}
            empty={<Empty title="Nothing has been sent automatically yet" icon={<SignalArt />}>{rule && !rule.enabled ? "Automatic release is off, so every signal waits below for a release by hand." : `A signal is sent by itself once it scores ${threshold} or more after research.`}</Empty>} columns={[
              { key: "u", header: "Instrument", render: (r) => <span className="row"><span className="strong">{r.candidate?.underlying ?? "—"}</span>{r.candidate && <SideTag side={r.candidate.side} />}{r.candidate?.dataSource === "FIXTURE" && <Badge tone="warn">Test data</Badge>}</span> },
              { key: "s", header: "Score", render: (r) => <span className="small">{r.successScore.label}</span>, sort: (r) => r.successScore.value },
              { key: "t", header: "Released", render: (r) => <span className="num">{formatIst(r.releasedAt)}</span>, sort: (r) => r.releasedAt },
              { key: "r", header: "Rule", render: (r) => <span className="muted small">score ≥ {r.threshold} · {ruleSourceText(r.ruleSource, r.ruleVersion)}</span> },
            ]} />}</Region>}
      </Report>
      <Report id="review" testId="held-back" title="Held back" note="Trade ideas that finished research but were not sent automatically, each with the reason. Release one anyway to send it to traders (each still decides for themselves), or reject it to keep it from everyone. A review is final."
        aside={pend ? <Badge tone={pend.length ? "warn" : "off"}>{pend.length}</Badge> : undefined}>
        {done && <p role="status" className="cs-pad small" data-testid="review-done">{done}</p>}
        {noQueue ? <div className="cs-pad"><Notice title="The review queue is not yours.">Market data is licensed to another administrator, so only that administrator reviews candidates. Nothing waits for you here.</Notice></div> :
          <Region q={rq} what="the review queue">{(d) => (<>
            {d.mode === "off" ? <div className="cs-pad"><Notice tone="warn" title="The review gate is off.">{d.note}</Notice></div> : <p className="cs-pad faint small">{d.note}</p>}
            {d.pending.length === 0 ? <Empty title="Nothing is held back" icon={<DecisionArt />} action={<div className="row"><Link className="btn" data-size="sm" href="/opportunities?s=scan">Scan now</Link><Link className="btn" data-size="sm" href="/opportunities?s=ideas">Submit an idea</Link></div>}>{`Trade ideas that score below ${threshold} after research, or that another check holds, appear here; stronger ones go to traders by themselves.`}</Empty> :
              <div className="table-wrap" role="region" tabIndex={0} aria-label="Candidates held back">
                <table className="cs-tbl">
                  <caption className="sr-only">Candidates held back, with their levels, why each was held and a release action on each row</caption>
                  <thead><tr><th scope="col">Instrument</th><th scope="col" data-num="">Entry</th><th scope="col" data-num="">Stop-loss</th><th scope="col" data-num="">Targets</th><th scope="col">Why held back</th><th scope="col">Valid until</th><th scope="col"><span className="sr-only">Release</span></th></tr></thead>
                  <tbody>{d.pending.map((c) => <QueueRow key={c.candidateId} c={c} detail={detail} now={now} onDone={setDone} />)}</tbody>
                </table>
              </div>}
          </>)}</Region>}
      </Report>
      {!noQueue && rq.data && rq.data.reviewed.length > 0 && <Reviewed rows={rq.data.reviewed} detail={detail} />}
      <Distribution role={user.role} />
    </ConsolePage>
  );
}

/** Why a pending candidate was not sent: the server's own label ("held back (score 74.9 < 75)"), never recomputed here. */
const HELD_STATUS: Record<string, Tone> = { HELD_BACK: "warn", NOT_SCREENED: "info", RULE_OFF: "off" };
function QueueRow({ c, detail, now, onDone }: { c: ReviewCandidateT; detail: boolean; now: number; onDone: (n: string) => void }) {
  const label = `${c.underlying} ${c.side}`, live = Date.parse(c.expiresAt) > now, soon = endsSoon(c.expiresAt, now), r = c.release ?? null;
  return (
    <tr aria-label={`Held back: ${label}`} data-testid="review-card" data-run={soon ? "attention" : undefined}>
      <td data-label="Instrument">
        <div className="row"><b>{c.underlying}</b><SideTag side={c.side} /><span className="faint xsmall">{c.exchange}</span>{c.dataSource === "FIXTURE" && <Badge tone="warn">Test data</Badge>}</div>
        <p className="cs-job-what">{sourceText(c.source)}{c.setup ? ` · ${words(c.setup)}` : ""} · created {formatIst(c.createdAt)}</p>
      </td>
      <td data-label="Entry" data-num="" className="nowrap">{entryText(c.entryLow, c.entryHigh)}</td>
      <td data-label="Stop-loss" data-num="" className="nowrap"><span className="down">{px(c.stopLoss)}</span></td>
      <td data-label="Targets" data-num=""><span className="up">{targetsText(c.targets)}</span></td>
      <td data-label="Why held back" data-testid="held-reason">
        {r ? <><Badge tone={HELD_STATUS[r.status] ?? "off"}>{r.label}</Badge>{r.successScore && <p className="cs-job-what">{r.successScore.label}</p>}{r.reason && <p className="cs-job-what">{r.reason}</p>}</> : <span className="faint small">Waiting for a review</span>}
      </td>
      <td data-label="Valid until"><Badge tone={soon ? "warn" : CANDIDATE_STATE[c.state]?.tone ?? "info"}>{soon ? "Ends within the hour" : CANDIDATE_STATE[c.state]?.text ?? words(c.state)}</Badge><p className="cs-job-what">{live ? `until ${formatIst(c.expiresAt)}` : "Expired"}</p></td>
      <td><div className="cs-acts">{detail && <Link className="btn" data-size="sm" href={`/opportunities/${c.candidateId}`}>Details</Link>}<ReviewButtons c={c} label={label} size="sm" onDone={onDone} release /></div></td>
    </tr>
  );
}

function Reviewed({ rows, detail }: { rows: NonNullable<ReturnType<typeof useReviewQueue>["data"]>["reviewed"]; detail: boolean }) {
  const router = useRouter();
  return (
    <Report title="Recently reviewed" note="Your latest decisions and where each candidate stands now. A row opens the candidate.">
      <Table caption="Recent reviews" rows={rows} rowKey={(r) => r.reviewId} onOpen={detail ? (r) => router.push(`/opportunities/${r.candidateId}`) : undefined} columns={[
        { key: "c", header: "Candidate", render: (r) => <span className="row"><span className="strong">{r.candidate?.underlying ?? "—"}</span>{r.candidate && <SideTag side={r.candidate.side} />}{r.candidate?.dataSource === "FIXTURE" && <Badge tone="warn">Test data</Badge>}</span> },
        { key: "d", header: "Review", render: (r) => <Badge tone={r.decision === "APPROVED" ? "ok" : "bad"}>{r.decision === "APPROVED" ? "Approved" : "Rejected"}</Badge>, sort: (r) => r.decision },
        { key: "r", header: "Reason", render: (r) => <span className="muted small">{r.reason ?? "—"}</span> },
        { key: "s", header: "Now", render: (r) => <CandidateState state={r.candidateState} /> },
        { key: "src", header: "Source", render: (r) => SOURCE[r.candidateSource] ?? words(r.candidateSource) },
        { key: "t", header: "When", render: (r) => <span className="num">{formatIst(r.reviewedAt)}</span>, sort: (r) => r.reviewedAt },
      ]} />
    </Report>
  );
}

/* ── candidates ───────────────────────────────────────────────────────────── */

const PAGE = 25;
export function CandidateTable({ rows, caption, detail }: { rows: CandidateView[]; caption: string; detail: boolean }) {
  const router = useRouter();
  return <Table caption={caption} rows={rows} rowKey={(c) => c.id} preview={null} onOpen={detail ? (c) => router.push(`/opportunities/${c.id}`) : undefined} columns={[
    { key: "u", header: "Instrument", render: (c) => <span className="row"><span className="strong">{c.underlying}{c.strike !== null ? ` ${c.strike}${c.optionType ? ` ${c.optionType}` : ""}` : ""}</span><SideTag side={c.side} />{c.dataSource === "FIXTURE" && <Badge tone="warn">Test data</Badge>}</span>, sort: (c) => c.underlying },
    { key: "s", header: "State", render: (c) => <CandidateState state={c.state} />, sort: (c) => CANDIDATE_STATE[c.state]?.text ?? c.state },
    { key: "src", header: "Source", render: (c) => SOURCE[c.source] ?? words(c.source), sort: (c) => c.source },
    { key: "e", header: "Entry", num: true, render: (c) => entryText(c.entryLow, c.entryHigh) },
    { key: "sl", header: "Stop-loss", num: true, render: (c) => <span className="down">{px(c.stopLoss)}</span> },
    { key: "r", header: "Rank", num: true, render: (c) => (c.rankScore === null ? "—" : String(c.rankScore)), sort: (c) => c.rankScore },
    { key: "t", header: "Created", render: (c) => <span className="num">{formatIst(c.createdAt)}</span>, sort: (c) => c.createdAt },
    { key: "x", header: "Valid until", render: (c) => <span className="num">{formatIst(c.expiresAt)}</span>, sort: (c) => c.expiresAt },
  ]} />;
}

function Candidates({ user }: { user: PublicUser }) {
  const [source, setSource] = useState<"" | "TELEGRAM" | "INDEPENDENT" | "ADMIN_IDEA">(""), [state, setState] = useState(""), [offset, setOffset] = useState(0);
  const q = useCandidates({ ...(source ? { source } : {}), ...(state ? { state } : {}), limit: PAGE, offset }), detail = mayOpenDetail(user.role, "/opportunities");
  const rq = useReviewQueue(), noQueue = isNoQueue(rq.error), rows = q.data?.candidates ?? [], fixture = rows.some((c) => c.dataSource === "FIXTURE"), list = q.data?.candidates ?? null, now = Date.now();
  return (<>
    <Summary label="Candidates at a glance">
      <Fig href="/opportunities#review" label="Held back" value={noQueue ? null : count(rq.data?.pending)} missing={noQueue ? "Reviewed by the market feed owner" : missing(rq)} sub="across every source" tone={rq.data?.pending.length ? "warn" : "off"} />
      <Fig label="In this list" value={count(list)} missing={missing(q)} sub={offset > 0 ? `from row ${offset + 1}, newest first` : "newest first, this page"} tone="info" />
      <Fig label="Ready for decision" value={count(list, (c) => c.state === "READY_FOR_DECISION")} missing={missing(q)} sub="in this list" tone="warn" />
      <Fig label="Still in research" value={count(list, (c) => c.state === "NEW" || c.state === "IN_RESEARCH")} missing={missing(q)} sub="in this list" tone="info" />
      <Fig label="Ending within an hour" value={count(list, (c) => endsSoon(c.expiresAt, now))} missing={missing(q)} sub="in this list" tone="off" />
    </Summary>
    <p className="cs-note">A candidate is a trade idea TWINS is tracking: it is researched, then waits for your review, then reaches traders. Filter by where it came from or where it stands; a row opens its page.</p>
    <FilterBar label="Filter the candidates" meta={<Rows n={list ? rows.length : null} of={offset > 0 ? `from row ${offset + 1}` : "on this page"} />}>
      <Chips label="Source" value={source} onChange={(v) => { setSource(v); setOffset(0); }} items={[{ id: "", label: "All sources" }, { id: "TELEGRAM", label: "Telegram" }, { id: "INDEPENDENT", label: "Scanner" }, { id: "ADMIN_IDEA", label: "Your ideas" }]} />
      <Chips label="State" value={state} onChange={(v) => { setState(v); setOffset(0); }} items={[{ id: "", label: "Any state" }, ...["NEW", "IN_RESEARCH", "READY_FOR_DECISION", "EXPIRED", "INVALIDATED", "SUPERSEDED", "WITHDRAWN"].map((s) => ({ id: s, label: CANDIDATE_STATE[s]?.text ?? words(s) }))]} />
    </FilterBar>
    {fixture && <Notice tone="warn" title="Contains test data.">Rows marked Test data come from fixtures, not the market.</Notice>}
    <Card flush>
      <Region q={q} what="the candidates" isEmpty={(d) => d.candidates.length === 0} empty={<Empty title={offset > 0 ? "No more candidates" : "No candidate matches"}>{offset > 0 ? "You have reached the end of the list." : source || state ? "Try another source or state." : "Candidates appear here when a Telegram message, a scan or your own idea proposes a trade."}</Empty>}>{(d) => <CandidateTable rows={d.candidates} caption="Candidates (a row opens its page)" detail={detail} />}</Region>
    </Card>
    <div className="cs-pager">
      <Button size="sm" disabled={offset === 0 || q.isFetching} onClick={() => setOffset((o) => (o - PAGE > 0 ? o - PAGE : 0))}>Newer</Button>
      <Button size="sm" disabled={rows.length < PAGE || q.isFetching} onClick={() => setOffset((o) => o + PAGE)}>Older</Button>
      <span className="faint small">{q.data ? `Showing ${rows.length ? `${offset + 1} to ${offset + rows.length}` : "none"}` : ""}</span>
    </div>
  </>);
}

/* ── scan now ─────────────────────────────────────────────────────────────── */

const SCAN_STATUS: Record<string, Tone> = { COMPLETED: "ok", SUCCEEDED: "ok", RUNNING: "info", STARTED: "info", FAILED: "bad", SKIPPED: "off" };
function Scan({ user }: { user: PublicUser }) {
  const q = useScans(10), scan = useScanNow(), [open, setOpen] = useState(false), [res, setRes] = useState<ScanRequestT | null>(null), detail = mayOpenDetail(user.role, "/opportunities");
  const latest = q.data?.scans[0], list = q.data?.scans ?? null;
  return (<>
    <Summary label="Scans at a glance">
      <Fig label="Latest scan" value={latest ? formatIst(latest.startedAt) : null} missing={q.data ? "No scan has run yet" : missing(q)} sub={latest ? (latest.slot?.startsWith("manual-") ? "requested by hand" : "on the schedule") : undefined} tone={latest ? "info" : "off"} />
      <Fig label="Its result" value={latest ? scanText(latest.status) : null} missing={q.data ? "No scan has run yet" : missing(q)} sub={latest?.errorKind ? words(latest.errorKind) : latest?.dataSource === "FIXTURE" ? "on test data" : undefined} tone={latest ? (SCAN_STATUS[latest.status] ?? "off") : "off"} />
      <Fig label="Candidates it found" value={latest ? String(latest.candidates) : null} missing={q.data ? "No scan has run yet" : missing(q)} sub={latest ? `from ${latest.universeSize} instrument${latest.universeSize === 1 ? "" : "s"}` : undefined} tone="info" href={detail ? "/opportunities?s=candidates" : undefined} />
      <Fig label="Failed, latest 10" value={count(list, (x) => x.status === "FAILED")} missing={missing(q)} sub={list ? `of ${list.length} scan${list.length === 1 ? "" : "s"} shown` : undefined} tone={list?.some((x) => x.status === "FAILED") ? "bad" : "ok"} />
    </Summary>
    <Card title="Ask for a scan" aside={latest ? <Freshness at={latest.startedAt} staleAfterSec={3_600} badAfterSec={86_400} /> : undefined}>
      <div className="stack">
        <p className="small muted">One scan of the configured instruments on the latest market data. It creates research candidates only: no order, approval or size. One request per minute.</p>
        {res && <p role="status" className="small" data-testid="scan-result">{res.status === "QUEUED" ? <>Scan requested at {formatIst(res.requestedAt)}. It appears below when the scanner has run it.</> : <>A scan was already requested this minute. Nothing new was added.</>}</p>}
        <div className="row"><Button variant="primary" onClick={() => { scan.reset(); setOpen(true); }} disabled={scan.isPending}><Radar aria-hidden />Scan now</Button></div>
      </div>
    </Card>
    <Card title="Latest scans" flush>
      <p className="card-body muted small">Every scan, scheduled or by hand: when it ran, whether it finished, and how many candidates it proposed.</p>
      <Region q={q} what="the scans" isEmpty={(d) => d.scans.length === 0} empty={<Empty title="No scan has run yet">Scans appear here once the scanner runs on its schedule or you press Scan now.</Empty>}>{(d) => <Table caption="Latest scans" rows={d.scans} rowKey={(x) => x.id} preview={null} columns={[
        { key: "t", header: "Started", render: (x) => <span className="num">{formatIst(x.startedAt)}</span>, sort: (x) => x.startedAt },
        { key: "k", header: "Kind", render: (x) => (x.slot?.startsWith("manual-") ? "By hand" : words(x.kind)) },
        { key: "s", header: "Result", render: (x) => <span className="row"><Badge tone={SCAN_STATUS[x.status] ?? "off"}>{scanText(x.status)}</Badge>{x.errorKind && <span className="faint small">{words(x.errorKind)}</span>}</span> },
        { key: "u", header: "Instruments", num: true, render: (x) => x.universeSize },
        { key: "c", header: "Candidates", num: true, render: (x) => x.candidates },
        { key: "d", header: "Data", render: (x) => (x.dataSource === "FIXTURE" ? <Badge tone="warn">Test data</Badge> : words(x.dataSource)) },
        { key: "f", header: "Finished", render: (x) => (x.completedAt ? formatIst(x.completedAt) : "Not finished") },
      ]} />}</Region>
    </Card>
    {detail && <p className="small"><Link href="/opportunities?s=candidates">See the candidates</Link></p>}
    <Dialog open={open} title="Scan now?" onClose={() => setOpen(false)}
      actions={<><Button onClick={() => setOpen(false)}>Back</Button><Button variant="primary" disabled={scan.isPending} onClick={() => scan.mutate(undefined, { onSuccess: (r) => { setRes(r); setOpen(false); } })}>{scan.isPending ? "Requesting…" : "Scan now"}</Button></>}>
      <p>The scanner runs one scan of the configured instruments now. New candidates go to research and then to your review. Nothing is ordered, approved or sized.</p>
      {scan.error && <p className="error-text" role="alert">{refusal(scan.error)}</p>}
    </Dialog>
  </>);
}

/* ── the administrator's ideas ────────────────────────────────────────────── */

const PROBLEM: Record<string, string> = {
  "underlying:INVALID": "The instrument symbol is not valid.", "exchange:INVALID": "The exchange is not valid.", "side:INVALID": "Choose buy or sell.", "entryKind:INVALID": "Choose how to enter.",
  "entryLow:INVALID": "The entry price must be above zero.", "entryHigh:INVALID": "The entry price must be above zero.", "stopLoss:INVALID": "The stop-loss must be above zero.", "invalidationPrice:INVALID": "The invalidation price must be above zero.",
  "targets:INVALID": "Give one to three targets above zero.", "thesis:LENGTH_20_TO_1000": "The thesis needs 20 to 1000 characters.", "invalidationCondition:LENGTH_10_TO_300": "The invalidation condition needs 10 to 300 characters.",
  "timeframe:INVALID": "Choose a timeframe.", "ttlMinutes:5_TO_10080": "Valid for must be 5 to 10080 minutes.", "family:INVALID": "The strategy family is not known.",
  "entry:LOW_ABOVE_HIGH": "The low end of the entry is above the high end.", "entry:AT_NEEDS_ONE_PRICE": "An entry 'at' a price needs one price.", "stopLoss:NOT_PROTECTIVE": "The stop-loss must be on the losing side of the entry.",
  "invalidationPrice:WRONG_SIDE": "The invalidation price must be on the losing side of the entry.", "invalidationPrice:BEYOND_STOP": "The invalidation price must not be beyond the stop-loss.",
  "targets:NOT_ON_PROFIT_SIDE": "Every target must be on the profit side of the entry.", "targets:NOT_MOVING_AWAY": "Each target must be further from the entry than the one before.",
};
const problemText = (r: string): string | null => PROBLEM[r] ?? (r.startsWith("rewardRisk:BELOW_") ? `The reward is too small for the risk (the minimum is ${r.slice("rewardRisk:BELOW_".length)} to 1).` : null);
const num = (s: string): number | null => { const t = s.trim(); if (!/^\d+(\.\d+)?$/.test(t)) return null; const n = Number(t); return Number.isFinite(n) && n > 0 ? n : null; };
const blank = { underlying: "", exchange: "NSE", side: "BUY" as "BUY" | "SELL", entryKind: "at" as AdminIdeaBodyT["entryKind"], entryLow: "", entryHigh: "", stopLoss: "", t1: "", t2: "", t3: "", invalidationPrice: "", invalidationCondition: "", thesis: "", timeframe: "INTRADAY" as AdminIdeaBodyT["timeframe"], ttl: "240", family: "" };

function Ideas({ user }: { user: PublicUser }) {
  const submit = useSubmitAdminIdea(), list = useCandidates({ source: "ADMIN_IDEA", limit: PAGE, offset: 0 }), detail = mayOpenDetail(user.role, "/opportunities");
  const [f, setF] = useState(blank), [open, setOpen] = useState(false), [res, setRes] = useState<AdminIdeaAnswerT | null>(null);
  const set = <K extends keyof typeof blank>(k: K) => (v: (typeof blank)[K]) => setF((x) => ({ ...x, [k]: v }));
  const one = f.entryKind === "at", lo = num(f.entryLow), hi = one ? lo : num(f.entryHigh), sl = num(f.stopLoss), inv = num(f.invalidationPrice), ttl = /^\d+$/.test(f.ttl.trim()) ? Number(f.ttl.trim()) : null;
  const tRaw = [f.t1, f.t2, f.t3].filter((t) => t.trim() !== ""), targets = tRaw.map(num);
  const body: AdminIdeaBodyT | null = /^[A-Za-z0-9&_-]{1,20}$/.test(f.underlying.trim()) && /^[A-Za-z]{2,10}$/.test(f.exchange.trim()) && lo !== null && hi !== null && sl !== null && inv !== null && targets.length >= 1 && targets.every((t) => t !== null)
    && f.invalidationCondition.trim().length >= 10 && f.invalidationCondition.trim().length <= 300 && f.thesis.trim().length >= 20 && f.thesis.trim().length <= 1000 && ttl !== null && ttl >= 5 && ttl <= 10_080
    ? { underlying: f.underlying.trim().toUpperCase(), exchange: f.exchange.trim().toUpperCase(), side: f.side, entryKind: f.entryKind, entryLow: lo, entryHigh: hi, stopLoss: sl, targets: targets as number[], invalidationPrice: inv,
      invalidationCondition: f.invalidationCondition.trim(), thesis: f.thesis.trim(), timeframe: f.timeframe, ttlMinutes: ttl, ...(f.family ? { family: f.family as NonNullable<AdminIdeaBodyT["family"]> } : {}) } : null;
  const send = () => { if (body) submit.mutate(body, { onSuccess: (r) => { setRes(r); setOpen(false); if (r.state === "CREATED") setF(blank); } }); };
  const rq = useReviewQueue(), noQueue = isNoQueue(rq.error), ideas = list.data?.candidates ?? null, newest = ideas?.[0];
  return (<>
    <Summary label="Your ideas at a glance">
      <Fig label="Ideas listed" value={count(ideas)} missing={missing(list)} sub={ideas && ideas.length === PAGE ? `the latest ${PAGE}` : "every idea you submitted"} tone="info" />
      <Fig label="Still being worked" value={count(ideas, (c) => c.state === "NEW" || c.state === "IN_RESEARCH" || c.state === "READY_FOR_DECISION")} missing={missing(list)} sub="new, in research or ready" tone="info" />
      <Fig href="/opportunities#review" label="Held back" value={noQueue ? null : count(rq.data?.pending, (c) => c.source === "ADMIN_IDEA")} missing={noQueue ? "Reviewed by the market feed owner" : missing(rq)} sub="your ideas not sent automatically" tone="warn" />
      <Fig label="Latest idea" value={newest ? newest.underlying : null} missing={list.data ? "None submitted yet" : missing(list)} sub={newest ? formatIst(newest.createdAt) : undefined} tone="off" href={newest && detail ? `/opportunities/${newest.id}` : undefined} />
    </Summary>
    <Notice title="Checked like any other candidate.">Your idea passes the same level rules and, when market data is fresh, the same structure check as a scanner candidate. It is then researched and risk-checked. Nothing is approved or ordered.</Notice>
    {res && <Card title={res.state === "CREATED" ? "Idea created" : "Already submitted today"}>
      <div className="stack">
        <p className="small" role="status">{res.note}</p>
        <KeyValue rows={[["Checked", words(res.validationStatus)], ["Structure check", res.structureChecked ? "Run on fresh market data" : `Not run${res.structureReason ? `: ${res.structureReason}` : ""}`], ["Missing information", res.missingInformation.length ? res.missingInformation.join(", ") : "None"]]} />
        {detail && <Link href={`/opportunities/${res.candidateId}`}>Open the candidate</Link>}
      </div>
    </Card>}
    <Card title="New idea">
      <p className="muted small">Describe the trade the way you see it: instrument, direction, entry, stop-loss, targets and why. Every field is checked before you can submit.</p>
      <form className="stack" onSubmit={(e) => { e.preventDefault(); if (body) { submit.reset(); setOpen(true); } }}>
        <div className="grid grid-3">
          <TextField id="idea-u" label="Instrument" hint="The symbol, for example NIFTY or RELIANCE" autoCapitalize="characters" maxLength={20} value={f.underlying} onChange={(e) => set("underlying")(e.target.value)} />
          <TextField id="idea-x" label="Exchange" maxLength={10} value={f.exchange} onChange={(e) => set("exchange")(e.target.value)} />
          <SelectField id="idea-s" label="Direction" value={f.side} onChange={(e) => set("side")(e.target.value as "BUY" | "SELL")} options={[{ value: "BUY", label: "Buy" }, { value: "SELL", label: "Sell" }]} />
          <SelectField id="idea-k" label="Entry" value={f.entryKind} onChange={(e) => set("entryKind")(e.target.value as AdminIdeaBodyT["entryKind"])} options={[{ value: "at", label: "At a price" }, { value: "above", label: "Above a level" }, { value: "below", label: "Below a level" }, { value: "range", label: "Within a range" }]} />
          <TextField id="idea-lo" label={one ? "Entry price" : "Entry low"} inputMode="decimal" value={f.entryLow} onChange={(e) => set("entryLow")(e.target.value)} />
          {!one && <TextField id="idea-hi" label="Entry high" inputMode="decimal" value={f.entryHigh} onChange={(e) => set("entryHigh")(e.target.value)} />}
          <TextField id="idea-sl" label="Stop-loss" inputMode="decimal" value={f.stopLoss} onChange={(e) => set("stopLoss")(e.target.value)} />
          <TextField id="idea-t1" label="Target 1" inputMode="decimal" value={f.t1} onChange={(e) => set("t1")(e.target.value)} />
          <TextField id="idea-t2" label="Target 2 (optional)" inputMode="decimal" value={f.t2} onChange={(e) => set("t2")(e.target.value)} />
          <TextField id="idea-t3" label="Target 3 (optional)" inputMode="decimal" value={f.t3} onChange={(e) => set("t3")(e.target.value)} />
          <TextField id="idea-inv" label="Invalidation price" hint="Where the idea is wrong; not beyond the stop-loss" inputMode="decimal" value={f.invalidationPrice} onChange={(e) => set("invalidationPrice")(e.target.value)} />
          <SelectField id="idea-tf" label="Timeframe" value={f.timeframe} onChange={(e) => set("timeframe")(e.target.value as AdminIdeaBodyT["timeframe"])} options={[{ value: "INTRADAY", label: "Intraday" }, { value: "POSITIONAL", label: "Positional" }, { value: "SCALPING", label: "Scalping" }]} />
          <TextField id="idea-ttl" label="Valid for (minutes)" hint="5 to 10080" inputMode="numeric" value={f.ttl} onChange={(e) => set("ttl")(e.target.value)} />
          <SelectField id="idea-fam" label="Strategy family (optional)" value={f.family} onChange={(e) => set("family")(e.target.value)} options={[{ value: "", label: "None" }, { value: "TREND_BREAKOUT", label: "Trend breakout" }, { value: "TREND_PULLBACK", label: "Trend pullback" }, { value: "MEAN_REVERSION", label: "Mean reversion" }, { value: "MOMENTUM", label: "Momentum" }]} />
        </div>
        <TextArea id="idea-cond" label="Invalidation condition (10 to 300 characters)" rows={2} maxLength={300} value={f.invalidationCondition} onChange={(e) => set("invalidationCondition")(e.target.value)} />
        <TextArea id="idea-th" label="Thesis (20 to 1000 characters)" rows={4} maxLength={1000} value={f.thesis} onChange={(e) => set("thesis")(e.target.value)} />
        {!body && <p className="faint small">Fill in every field above (prices as plain numbers) to submit.</p>}
        <div className="row"><Button type="submit" variant="primary" disabled={!body || submit.isPending}>Submit idea</Button></div>
      </form>
    </Card>
    <Card title="Your ideas" flush>
      <p className="card-body muted small">Every idea you submitted and where it stands now. A row opens the candidate.</p>
      <Region q={list} what="your ideas" isEmpty={(d) => d.candidates.length === 0} empty={<Empty title="No idea submitted yet">Fill in the form above; your idea then appears here and moves through research like any other candidate.</Empty>}>{(d) => <CandidateTable rows={d.candidates} caption="Your ideas (a row opens its page)" detail={detail} />}</Region>
    </Card>
    <Dialog open={open} title="Submit this idea?" onClose={() => setOpen(false)}
      actions={<><Button onClick={() => setOpen(false)}>Back</Button><Button variant="primary" disabled={!body || submit.isPending} onClick={send}>{submit.isPending ? "Submitting…" : "Submit idea"}</Button></>}>
      {body && <>
        <p><b>{body.underlying}</b> {body.side === "BUY" ? "buy" : "sell"} becomes a new candidate. TWINS checks its levels, researches it and risk-checks it like any other. Nothing is approved or ordered.</p>
        <KeyValue rows={[["Entry", entryText(body.entryLow, body.entryHigh)], ["Stop-loss", px(body.stopLoss)], ["Targets", targetsText(body.targets)], ["Invalidation", px(body.invalidationPrice)], ["Valid for", `${body.ttlMinutes} minutes`]]} />
      </>}
      {submit.error && <p className="error-text" role="alert">{refusal(submit.error, problemText)}</p>}
    </Dialog>
  </>);
}

/* ── auto-release ─────────────────────────────────────────────────────────── */

function AutoRelease({ user }: { user: PublicUser }) {
  const q = useAutoRelease(), prof = useAccountProfile(), save = useApproveAutoRelease(), detail = mayOpenDetail(user.role, "/opportunities"), router = useRouter();
  const owner = prof.data?.superAdmin === true;
  return (
    <Region q={q} what="the auto-release rule">{(d) => {
      // `effective` (0114): the rule in force, the owner's latest version or, with none saved, the platform default (ON at 75). A service before 0114 has no `effective`: the saved version is read.
      const eff = d.effective ?? (d.current ? { source: "OWNER_POLICY" as const, version: d.current.version, enabled: d.current.enabled, threshold: d.current.minStrength, comparison: "score >= threshold" as const, defaultThreshold: AUTO_RELEASE_DEFAULT_MIN_SCORE } : null);
      const on = eff ? eff.enabled : d.status === "ON", threshold = eff?.threshold ?? AUTO_RELEASE_DEFAULT_MIN_SCORE, dflt = eff?.defaultThreshold ?? AUTO_RELEASE_DEFAULT_MIN_SCORE;
      return (<>
        <div data-testid="auto-rule-banner"><StatusLine tone={on ? "ok" : "warn"}>{eff ? ruleBannerText(eff) : on ? `Automatic release ON: score ≥ ${threshold}` : "Automatic release OFF: every signal waits for a release by hand"}</StatusLine></div>
        <Summary label="Auto-release at a glance">
          <Fig label="Status" value={on ? "On" : "Off"} sub={on ? "strong signals are sent without your review" : "every signal waits for your release"} tone={on ? "info" : "off"} testId="kpi-auto-status" />
          <Fig label="Minimum strength" value={`${threshold} / 100`} sub={`a strength, not a chance of profit${eff?.source === "PLATFORM_DEFAULT" ? " · platform default" : ""}`} tone="off" testId="kpi-auto-threshold" />
          <Fig label="Sent without review" value={String(d.recent.length)} sub={d.recent.length ? "in the recent record" : "nothing yet"} tone={d.recent.length ? "info" : "off"} />
          <Fig label="Rule in force" value={eff ? (eff.source === "PLATFORM_DEFAULT" ? "Platform default" : `Version ${eff.version ?? "—"}`) : null} missing="Not reported by the server"
            sub={d.current ? `saved ${formatIst(d.current.approvedAt)} ${d.current.approvedByMe ? "by you" : "by another administrator"}` : `no rule saved: ${dflt} or more is sent automatically`} tone="off" />
        </Summary>
        <p className="muted small">A signal is sent to traders without your review when its strength is {threshold} or more (score ≥ {threshold}). Weaker signals, and any whose research was not supportive, wait for you as held back. The strength (0 to 100) ranks signals; it is not a probability of profit and is not yet calibrated on real outcomes. Strength model: {d.strengthModel}.</p>
        {d.notes.length > 0 && <Card title="How it works"><ul className="bullets">{d.notes.map((n, i) => <li key={i}>{n}</li>)}</ul></Card>}
        {owner ? <RuleForm key={d.current?.version ?? 0} current={d.current} effective={{ enabled: on, threshold }} save={save} onConflict={() => void q.refetch()} />
          : <Notice title="Read only.">{prof.isLoading ? "Checking your access…" : prof.error ? "Your account details could not be read, so the rule is shown read only." : "Only the platform owner changes this rule, because it applies to every administrator's traders."}</Notice>}
        <Card title="Sent without review" flush>
          <p className="card-body muted small">The signals the rule sent on its own. A row opens the candidate.</p>
          <Table caption="Signals sent by the rule" rows={d.recent} rowKey={(r) => `${r.candidateId}-${r.releasedAt}`} preview={null} onOpen={detail ? (r) => router.push(`/opportunities/${r.candidateId}`) : undefined} empty={<Empty title="Nothing has been sent by the rule">{on ? `Signals with a strength of ${threshold} or more appear here when the rule sends them.` : "The rule is off, so every signal waits for your release instead."}</Empty>} columns={[
            { key: "u", header: "Instrument", render: (r) => <span className="strong">{r.underlying}</span> }, { key: "s", header: "Side", render: (r) => (r.side === "BUY" || r.side === "SELL" ? <SideTag side={r.side} /> : r.side) },
            { key: "src", header: "Source", render: (r) => SOURCE[r.source] ?? words(r.source) }, { key: "st", header: "Strength", render: (r) => <span className="small">{r.successScore?.label ?? `Strength ${r.strength}/100`} (min {r.minStrength})</span> },
            { key: "t", header: "Released", render: (r) => <span className="num">{formatIst(r.releasedAt)}</span>, sort: (r) => r.releasedAt },
          ]} />
        </Card>
        <Card title="Rule history" fold flush>
          <p className="card-body muted small">Every saved version of the rule, who approved it and why. The newest version is the one in force; with none saved, the platform default ({dflt} or more) applies.</p>
          <Table caption="Auto-release rule versions" rows={d.history} rowKey={(h) => String(h.version)} empty={<Empty title="No rule has been saved">{`The platform default applies: a strength of ${dflt} or more is sent automatically.`}</Empty>} columns={[
            { key: "v", header: "Version", num: true, render: (h) => h.version, sort: (h) => h.version }, { key: "e", header: "Status", render: (h) => <Badge tone={h.enabled ? "ok" : "off"}>{h.enabled ? "On" : "Off"}</Badge> },
            { key: "m", header: "Minimum strength", num: true, render: (h) => h.minStrength }, { key: "n", header: "Why", render: (h) => <span className="muted small">{h.note}</span> },
            { key: "a", header: "Approved", render: (h) => `${formatIst(h.approvedAt)}${h.approvedByMe ? " · you" : ""}` },
          ]} />
        </Card>
      </>);
    }}</Region>
  );
}

function RuleForm({ current, effective, save, onConflict }: { current: { version: number; enabled: boolean; minStrength: number } | null; effective: { enabled: boolean; threshold: number }; save: ReturnType<typeof useApproveAutoRelease>; onConflict: () => void }) {
  const [enabled, setEnabled] = useState(current?.enabled ?? effective.enabled), [min, setMin] = useState(String(current?.minStrength ?? effective.threshold ?? SUGGESTED_MIN_STRENGTH)), [note, setNote] = useState(""), [open, setOpen] = useState(false), [done, setDone] = useState<string | null>(null);
  const m = /^\d{1,3}$/.test(min.trim()) ? Number(min.trim()) : null, okMin = m !== null && m >= 1 && m <= 100, okNote = note.trim().length >= 10 && note.trim().length <= 300, expected = current?.version ?? 0;
  const run = () => { if (!okMin || m === null) return; save.mutate({ enabled, minStrength: m, note: note.trim(), expectedVersion: expected }, {
    onSuccess: (r) => { setOpen(false); setDone(`Saved as version ${r.rule.version}.`); },
    onError: (e) => { if (e instanceof ApiError && e.reasons.includes("concurrent_change")) onConflict(); },
  }); };
  return (
    <Card title="Change the rule">
      <form className="stack" onSubmit={(e) => { e.preventDefault(); if (okMin && okNote) { save.reset(); setOpen(true); } }}>
        {done && <p role="status" className="small">{done}</p>}
        <div className="row"><Switch checked={enabled} onChange={setEnabled} label="Auto-release on" /><span className="small">{enabled ? "On: strong signals reach traders without your review" : "Off: every signal waits for your release"}</span></div>
        <div className="grid grid-2">
          <TextField id="ar-min" label={`Minimum strength (${effective.threshold} or more is sent automatically)`} hint={`A strength from 1 to 100, never a probability of profit. The platform default is ${AUTO_RELEASE_DEFAULT_MIN_SCORE}.`} inputMode="numeric" value={min} onChange={(e) => setMin(e.target.value)} error={min && !okMin ? "A whole number from 1 to 100." : null} />
        </div>
        <TextArea id="ar-note" label="Why (10 to 300 characters)" rows={2} maxLength={300} value={note} onChange={(e) => setNote(e.target.value)} />
        <div className="row"><Button type="submit" variant="primary" disabled={!okMin || !okNote || save.isPending}>Save rule</Button></div>
      </form>
      <Dialog open={open} title={enabled ? "Turn auto-release on?" : "Save auto-release as off?"} onClose={() => setOpen(false)}
        actions={<><Button onClick={() => setOpen(false)}>Back</Button><Button variant="primary" disabled={save.isPending} onClick={run}>{save.isPending ? "Saving…" : "Save rule"}</Button></>}>
        <p>{enabled ? <>Signals with a strength of <b>{m}</b> or more will reach every administrator&apos;s traders without a manual review. Signals below it, and any whose research is not supportive or was halted, wait as held back.</> : <>Every signal will wait for a release by hand before any trader receives it.</>} This replaces {expected ? `version ${expected}` : "the platform default"}. Paper only.</p>
        {save.error && <p className="error-text" role="alert">{refusal(save.error)}</p>}
      </Dialog>
    </Card>
  );
}
