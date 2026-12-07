"use client";
/**
 * One candidate, its own page at /opportunities/[id]. From the top: what it is and its state; the plan (entry, stop-loss, targets; a candidate carries no size, which TWINS sets per
 * trader after release); what can be done now (the administrator's review while the candidate waits in the review queue); then where it came from (source, evidence as recorded),
 * the research, and the history (lifecycle changes and the review).
 * The only write is the review (useReviewCandidate, shared with the Review screen): approve or reject after a dialog, refusals in plain words. The review is offered only while this
 * candidate is in the administrator's own review queue; an administrator without a queue (not the feed owner) is told so. Every figure is the server's. Paper only.
 */
import Link from "next/link";
import { useState } from "react";
import type { CandidateDetailResponse, PublicUser } from "@twins/api-contracts";
import { useCandidate } from "@/api/hooks";
import { useReviewQueue } from "@/api/adminReviewHooks";
import { formatIst, formatPrice } from "@/lib/format";
import { Badge, Card, Empty, KeyValue, Notice, Region, SideTag } from "@/design/ui";
import { BackLink, ConsoleRoot, Fig, ReportHead, Summary } from "../admin/console";
import { CANDIDATE_STATE, CandidateState, ReviewButtons, entryText, isNoQueue, sourceText, targetsText } from "../admin/Review";
import { mayOpen, mayOpenDetail, words } from "../shared/parts";

export function CandidatePage({ id, user }: { id: string; user: PublicUser }) {
  const q = useCandidate(id), back = mayOpen(user.role, "/opportunities") ? { href: "/opportunities", label: "Signals sent" } : { href: "/signals", label: "Signals" };
  return (
    <ConsoleRoot path="/opportunities/[id]">
      <BackLink href={back.href} label={back.label} />
      <Region q={q} what="this candidate" empty={<Empty title="This candidate was not found" />}>{(d) => <Body d={d} user={user} />}</Region>
    </ConsoleRoot>
  );
}

function Body({ d, user }: { d: CandidateDetailResponse; user: PublicUser }) {
  const c = d.candidate, admin = user.role === "ADMIN", live = Date.parse(c.expiresAt) > Date.now();
  const title = `${c.underlying}${c.strike !== null ? ` ${c.strike}${c.optionType ? ` ${c.optionType}` : ""}` : ""}`;
  return (
    <>
      <div className="cs-top">
        <ReportHead eyebrow={<>{c.exchange} · {c.optionType ? "Options" : "Cash"}{c.expiry ? ` · expiry ${c.expiry}` : ""} · {sourceText(c.source)}</>}
          title={<>{title}<SideTag side={c.side}>{c.side}{c.optionType ? ` ${c.optionType}` : ""}</SideTag></>}
          purpose={<>{c.setup ? words(c.setup) : "No setup named"} · created {formatIst(c.createdAt)}. A candidate carries no size: TWINS sizes it for each trader after release.</>}
          meta={<div className="row"><CandidateState state={c.state} />{c.dataSource === "FIXTURE" && <Badge tone="warn">Test data</Badge>}</div>} />
      </div>
      <Summary label="This candidate at a glance">
        <Fig label="Where it stands" value={CANDIDATE_STATE[c.state]?.text ?? words(c.state)} sub={sourceText(c.source)} tone={CANDIDATE_STATE[c.state]?.tone ?? "info"} />
        {admin && <ReviewKpi id={c.id} />}
        <Fig label="Valid until" value={formatIst(c.expiresAt)} sub={live ? "still valid" : "validity passed"} tone={live ? "info" : "off"} />
        <Fig label="Rank" value={c.rankScore === null ? null : String(c.rankScore)} missing="Not ranked yet" sub="as ranked by the server" tone="off" />
        <Fig label="Research" value={d.research.status ? words(d.research.status) : null} missing="No research has run yet" sub={d.research.assessment ? `assessment: ${words(d.research.assessment).toLowerCase()}` : undefined} tone={d.research.status ? "info" : "off"}
          href={mayOpenDetail(user.role, "/research") ? `/research/${c.id}` : undefined} />
      </Summary>
      {c.stateReason && <Notice tone={c.state === "INVALIDATED" ? "bad" : "info"} title="Why it is in this state.">{c.stateReason}</Notice>}
      {c.supersededBy && <Notice title="Replaced.">A newer candidate replaced this one. <Link href={`/opportunities/${c.supersededBy}`}>Open the newer candidate</Link></Notice>}
      <Summary label="The plan">
        <Fig missing="Not available" label="Entry" value={entryText(c.entryLow, c.entryHigh)} sub={words(c.entryKind)} />
        <Fig label="Stop-loss" value={c.stopLoss === null ? null : formatPrice(String(c.stopLoss))} tone="bad" missing="Not set" />
        <Fig label="Targets" value={c.targets.length ? targetsText(c.targets) : null} tone="ok" missing="None" />
        <Fig label="Size" value={null} missing="Set for each trader after release" />
        <Fig missing="Not available" label="Valid until" value={formatIst(c.expiresAt)} sub={live ? undefined : "Validity passed"} />
      </Summary>
      <div className="grid grid-main">
        <div className="stack">
          <Evidence d={d} />
          <Research d={d} user={user} />
          {admin ? <AdminHistory d={d} /> : <History d={d} />}
        </div>
        <div className="stack">
          {admin && <Card title="Your review"><div className="stack"><p className="muted small">Approve to offer it to traders (each still decides), or reject to keep it from everyone. A review is final.</p><ReviewPanel c={c} /></div></Card>}
          <Card title="Details">
            <KeyValue rows={[
              ["Source", sourceText(c.source)], ["Data", c.dataSource === "FIXTURE" ? "Test data" : words(c.dataSource)], ["Rank", c.rankScore === null ? "Not ranked" : String(c.rankScore)],
              ["Last checked", c.lastValidatedAt ? formatIst(c.lastValidatedAt) : "Not yet"], ["Research attempts", String(c.researchAttempts)], ["Created", formatIst(c.createdAt)],
            ]} />
            <p className="faint small">A candidate is a proposal for research. It carries no order, approval or size. Paper trading only.</p>
          </Card>
        </div>
      </div>
    </>
  );
}

/** The administrator's review of this candidate as one key figure: waiting, approved, rejected, or not in their queue. */
function ReviewKpi({ id }: { id: string }) {
  const rq = useReviewQueue(), noQueue = isNoQueue(rq.error), waiting = rq.data?.pending.some((p) => p.candidateId === id), past = rq.data?.reviewed.find((r) => r.candidateId === id);
  const value = noQueue ? null : !rq.data ? null : waiting ? "Waiting for you" : past ? (past.decision === "APPROVED" ? "Approved" : "Rejected") : "Not in your queue";
  return <Fig label="Your review" value={value} missing={noQueue ? "Reviewed by the market feed owner" : rq.isLoading ? "Loading…" : "Could not be read"}
    sub={past ? formatIst(past.reviewedAt) : waiting ? "no trader receives it until you approve" : undefined} tone={waiting ? "warn" : past ? (past.decision === "APPROVED" ? "ok" : "bad") : "off"} href={waiting ? "/opportunities#review" : undefined} testId="kpi-candidate-review" />;
}

/** The review while this candidate waits in the administrator's own queue; otherwise what happened, or why there is nothing to do. */
function ReviewPanel({ c }: { c: CandidateDetailResponse["candidate"] }) {
  const rq = useReviewQueue(), [done, setDone] = useState<string | null>(null);
  if (isNoQueue(rq.error)) return <p className="small muted">The review queue belongs to the administrator who holds the market data licence, so this candidate is reviewed there.</p>;
  return (
    <Region q={rq} what="the review queue">{(d) => {
      const waiting = d.pending.find((p) => p.candidateId === c.id), past = d.reviewed.find((r) => r.candidateId === c.id);
      if (done) return <p role="status" className="small" data-testid="review-done">{done}</p>;
      if (waiting) return (
        <div className="stack">
          <p className="small muted">{d.mode === "off" ? "The review gate is off, so traders' own settings decide distribution. Your review is still recorded." : "Waiting for you. No trader receives it until you approve it."}</p>
          <ReviewButtons c={waiting} label={`${c.underlying} ${c.side}`} onDone={setDone} />
        </div>
      );
      if (past) return <div className="stack"><p className="row"><Badge tone={past.decision === "APPROVED" ? "ok" : "bad"}>{past.decision === "APPROVED" ? "Approved" : "Rejected"}</Badge><span className="small muted">{formatIst(past.reviewedAt)}</span></p>{past.reason && <p className="small">{past.reason}</p>}<p className="faint small">A review is final.</p></div>;
      return <p className="small muted">Nothing to review: this candidate is not in your review queue ({(CANDIDATE_STATE[c.state]?.text ?? words(c.state)).toLowerCase()}). The queue shows the latest 50.</p>;
    }}</Region>
  );
}

/** One recorded evidence item as labelled text. Inner shapes are not guaranteed, so nothing is computed from them. */
const show = (v: unknown): string => {
  if (v === null || v === undefined) return "—";
  if (typeof v === "string" || typeof v === "number" || typeof v === "boolean") return String(v);
  if (Array.isArray(v) && v.every((x) => x === null || ["string", "number", "boolean"].includes(typeof x))) return v.map((x) => String(x)).join(", ") || "—";
  const s = JSON.stringify(v) ?? "—"; return s.length > 240 ? `${s.slice(0, 240)}…` : s;
};
/**
 * 5 Dec 2026: the scanner's `learned_rule` evidence (packages/opportunity learnedRuleEvidence): the platform owner's ACTIVE learned rule set backed this setup. Read defensively: a field
 * of an unexpected type is shown as not recorded, never guessed. A historical association on held-out calls, not a prediction.
 */
interface LearnedRuleEvidence { setVersion: number | null; algorithm: string | null; features: Array<[string, string]>; rules: Array<{ key: string; conditions: string; trades: number | null; winRate: number | null; expectancyR: number | null }>; note: string | null }
const rec = (v: unknown): Record<string, unknown> | null => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null);
const numOr = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
const strOr = (v: unknown): string | null => (typeof v === "string" && v ? v : null);
export function readLearnedRule(e: unknown): LearnedRuleEvidence | null {
  const o = rec(e); if (!o || o["kind"] !== "learned_rule") return null;
  const f = rec(o["features"]) ?? {}, rules = Array.isArray(o["rules"]) ? o["rules"] : [];
  return {
    setVersion: numOr(o["ruleSetVersion"]), algorithm: strOr(o["algorithm"]), note: strOr(o["note"]),
    features: Object.entries(f).filter(([, v]) => typeof v === "string").map(([k, v]) => [words(k.replace(/([a-z])([A-Z])/g, "$1_$2").toUpperCase()), words(String(v))]),
    rules: rules.map((r) => rec(r)).filter((r): r is Record<string, unknown> => !!r).map((r) => {
      const h = rec(r["holdout"]) ?? {}, c = rec(r["conditions"]) ?? {};
      return { key: strOr(r["ruleKey"]) ?? "Rule", conditions: Object.entries(c).map(([k, v]) => `${words(k.replace(/([a-z])([A-Z])/g, "$1_$2").toUpperCase())}: ${words(String(v))}`).join(" · ") || "—", trades: numOr(h["trades"]), winRate: numOr(h["winRate"]), expectancyR: numOr(h["expectancyR"]) };
    }),
  };
}
const wonOf = (trades: number | null, rate: number | null): string => (trades === null || rate === null ? "—" : `${(rate * trades).toFixed(0)} of ${trades} won`);
const rText = (v: number | null): string => (v === null ? "—" : `${v >= 0 ? "+" : ""}${v.toFixed(2)}R per trade`);
function LearnedRule({ x }: { x: LearnedRuleEvidence }) {
  return (
    <div data-testid="learned-rule-evidence" className="stack">
      <h3 className="small strong">Learned rule (signal history)</h3>
      <p className="small">This setup matches {x.rules.length === 1 ? "a rule" : `${x.rules.length} rules`} of the active learned rule set{x.setVersion !== null ? ` (version ${x.setVersion})` : ""}, so it was ranked up. The figures are from held-out channel calls the learner never trained on.</p>
      {x.features.length > 0 && <KeyValue rows={x.features} />}
      <ul className="bullets">{x.rules.map((r, i) => <li key={i}><span className="strong">{r.conditions}</span> <span className="muted small">· held out: {wonOf(r.trades, r.winRate)}, {rText(r.expectancyR)}</span></li>)}</ul>
      <p className="faint xsmall">{x.note ?? "A historical association, not a prediction and not an approval."}{x.algorithm ? ` Method ${x.algorithm}.` : ""}</p>
    </div>
  );
}
function Evidence({ d }: { d: CandidateDetailResponse }) {
  const learned = d.evidence.map(readLearnedRule).filter((x): x is LearnedRuleEvidence => !!x);
  const items = d.evidence.filter((e) => !readLearnedRule(e)).map((e, i) => {
    const o = e && typeof e === "object" && !Array.isArray(e) ? (e as Record<string, unknown>) : { value: e };
    const kind = typeof o["kind"] === "string" ? (o["kind"] as string) : `Item ${i + 1}`;
    return { i, kind, rows: Object.entries(o).filter(([k]) => k !== "kind").slice(0, 12).map(([k, v]) => [words(k.replace(/([a-z])([A-Z])/g, "$1_$2").toUpperCase()), show(v)] as [string, string]) };
  });
  return (
    <Card title="Source and evidence">
      <div className="stack">
        <p className="small">{d.candidate.source === "TELEGRAM" ? "Read from a Telegram channel message." : d.candidate.source === "INDEPENDENT" ? "Found by the TWINS scanner on market data." : "Proposed by an administrator and checked by the same rules."}</p>
        {learned.map((x, i) => <LearnedRule key={`lr-${i}`} x={x} />)}
        {items.length === 0 && learned.length === 0 ? <p className="faint small">No evidence was recorded for this candidate.</p> : items.map((x) => (
          <div key={x.i}><h3 className="small strong">{words(x.kind.toUpperCase())}</h3>{x.rows.length ? <KeyValue rows={x.rows} /> : <p className="faint small">No details.</p>}</div>
        ))}
        <p className="faint xsmall">Shown as recorded. Nothing here is recalculated.</p>
      </div>
    </Card>
  );
}

function Research({ d, user }: { d: CandidateDetailResponse; user: PublicUser }) {
  const r = d.research;
  return (
    <Card title="Research" aside={mayOpenDetail(user.role, "/research") ? <Link href={`/research/${d.candidate.id}`}>Full research</Link> : undefined}>
      <div className="stack">
        <p className="muted small">Before review, TWINS researches every candidate: does the market support it, and what could break it.</p>
        {r.status === null && r.packageId === null ? <p className="small muted">No research has run on this candidate yet.</p> :
          <KeyValue rows={[["Status", r.status ? words(r.status) : "Not recorded"], ["Assessment", r.assessment ? words(r.assessment) : "Not yet"], ["Package", r.packageVersion !== null ? `Version ${r.packageVersion}` : "None yet"]]} />}
      </div>
    </Card>
  );
}

/** An administrator's history also carries the review, from their own review queue (a trader never reads that route). */
function AdminHistory({ d }: { d: CandidateDetailResponse }) {
  const rq = useReviewQueue();
  return <History d={d} review={rq.data?.reviewed.find((r) => r.candidateId === d.candidate.id)} />;
}
function History({ d, review }: { d: CandidateDetailResponse; review?: { reviewedAt: string; decision: "APPROVED" | "REJECTED"; reason: string | null } }) {
  const rows = [
    ...d.lifecycle.map((e, i) => ({ k: `l${i}`, at: e.at, title: e.from ? `${CANDIDATE_STATE[e.from]?.text ?? words(e.from)} to ${CANDIDATE_STATE[e.to]?.text ?? words(e.to)}` : CANDIDATE_STATE[e.to]?.text ?? words(e.to), sub: e.reason })),
    ...(review ? [{ k: "review", at: review.reviewedAt, title: review.decision === "APPROVED" ? "Approved for distribution" : "Rejected in review", sub: review.reason }] : []),
  ].sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0));
  return (
    <Card title="History" flush>
      <p className="card-body muted small">Every change of state and the review, newest first.</p>
      {rows.length === 0 ? <Empty title="Nothing recorded yet">Changes of state and the review appear here as they happen.</Empty> :
        <ul className="list" aria-label="What happened">{rows.map((r) => <li key={r.k}><div className="li-main"><div className="li-title">{r.title}</div>{r.sub && <div className="li-sub">{r.sub}</div>}</div><div className="li-aside faint xsmall">{formatIst(r.at)}</div></li>)}</ul>}
    </Card>
  );
}
