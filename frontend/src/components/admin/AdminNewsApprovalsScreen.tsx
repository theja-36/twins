"use client";
import { FilterTabs, RSection, RefSplit, RefToolbar, SearchBox } from "@/ui/reference";
import Link from "next/link";

import { useState } from "react";
import { newsError, useAdminNewsApprovals, useDecideNewsApproval, type AdminNewsApprovalT } from "@/api/newsHooks";
import { useAdminDecideWebRules, useAdminWebRules, useSetWebGovernance, useWebGovernance, useWebTermsHistory, webError, type AdminWebRuleT } from "@/api/webHooks";
import { deriveState } from "@/state/dataState";
import { formatIst } from "@/lib/format";
import { Banner, Button, Explain, Field, PageHead } from "@/ui/primitives";
import { DataTable } from "@/ui/table";
import { DataRegion } from "@/ui/state";
import { LoadedAt } from "@/components/desk/parts";
import { Dialog } from "@/ui/dialog";
import { TermsEvidenceFields, TermsEvidenceSummary, useTermsEvidenceForm } from "@/components/integrations/TermsEvidence";

const usd = (n: number | null): string => (n === null ? "n/a" : `$${n.toFixed(4)}`);
/** A website's terms request names the website (start page, allowed domains, connection name) and the terms page to read (Phase 1, 21 Nov 2026). Null for any other request. */
const website = (a: AdminNewsApprovalT): { startUrl: string; domains: string; name: string; termsUrl: string } | null => {
  const p = a.permittedInput as Record<string, unknown>, start = p["startUrl"], terms = p["termsUrl"], names = p["allowedDomains"], name = p["connectionName"];
  if (a.kind !== "LICENCE" || a.subject !== "web-crawl" || typeof start !== "string" || typeof terms !== "string" || !terms.startsWith("https://")) return null;
  return { startUrl: start, domains: Array.isArray(names) ? names.filter((d) => typeof d === "string").join(", ") : "", name: typeof name === "string" ? name : "", termsUrl: terms };
};
const NOTE_MIN = 10;
/** Why the server says a request cannot be approved by this administrator (0080). The screen only explains; the server and the database decide. */
const BLOCKED: Record<string, string> = {
  NO_SNAPSHOT: "made before 21 Nov 2026 and names no website: reject it and ask for a new request",
  CONNECTION_GONE: "its website connection no longer exists: reject it",
  OUTDATED: "the connection now points at another website: reject it, then a new request can be made for the current one",
  SECOND_ADMIN_REQUIRED: "your own request: a second administrator must approve it (the platform owner's policy)",
};
const who = (self: boolean, ref: string | null, you = "you"): string => (self ? you : ref ? `administrator ${ref}` : "an administrator");
const ExtLink = ({ href }: { href: string }) => <a href={href} target="_blank" rel="noopener noreferrer nofollow">{href}</a>;

/** The owner's switch: a second administrator approves a website's terms and extraction rules (0080). Only the platform owner changes it, with a reason; every version is kept. */
function GovernancePolicy() {
  const g = useWebGovernance(), set = useSetWebGovernance(), [reason, setReason] = useState(""), p = g.data?.policy, err = set.isError ? webError(set.error) : null;
  return (
    <RSection n={1} icon="shield" className="page-block" id="na-g" title="Website approval policy" aside={<LoadedAt updatedAt={g.dataUpdatedAt} />}>
      <DataRegion state={deriveState({ loading: g.isLoading, error: g.error, hasData: !!g.data, empty: false, privateRoute: false })} what="policy" onRetry={() => void g.refetch()}>
        {p && <div className="grid" data-testid="na-policy">
          <p className="small"><b>{p.requireSecondAdmin ? "A second administrator must approve" : "The requesting administrator may approve"}</b> a website&apos;s terms and its extraction rules. <span className="muted">Version {p.version}, set {formatIst(p.updatedAt)}{p.updatedByRef ? ` by ${who(p.updatedBySelf, p.updatedByRef)}` : ""}{p.changeReason ? ` · “${p.changeReason}”` : ""}.</span></p>
          {g.data?.isPlatformOwner ? <form className="grid" onSubmit={(e) => { e.preventDefault(); set.mutate({ requireSecondAdmin: !p.requireSecondAdmin, reason: reason.trim() }, { onSuccess: () => setReason("") }); }}>
            <Field id="na-g-reason" label="Why the policy changes (10 to 500 characters)" value={reason} maxLength={500} onChange={(e) => setReason(e.target.value)} />
            <div><Button type="submit" disabled={set.isPending || reason.trim().length < 10}>{p.requireSecondAdmin ? "Allow the requester to approve" : "Require a second administrator"}</Button></div>
          </form> : <p className="xs muted">Only the platform owner changes this.</p>}
          {err && <Banner label={err.title.toUpperCase()}>{err.detail}</Banner>}
          {g.data && g.data.history.length > 1 && <Explain summary="Every version">
            <ul className="plain small">{g.data.history.map((h) => <li key={h.version}>v{h.version} · {h.requireSecondAdmin ? "second administrator required" : "requester may approve"} · {formatIst(h.changedAt)}{h.changedByRef ? ` by ${who(h.changedBySelf, h.changedByRef)}` : ""}{h.changeReason ? ` · “${h.changeReason}”` : ""}</li>)}</ul>
          </Explain>}
        </div>}
      </DataRegion>
    </RSection>
  );
}

/** A second administrator's queue of extraction rules (0080): each draft with the website it was written for and the connection's website now. */
function RulesQueue() {
  const q = useAdminWebRules(), decide = useAdminDecideWebRules(), [note, setNote] = useState(""), rows = q.data?.versions ?? [], err = decide.isError ? webError(decide.error) : null;
  return (
    <RSection n={3} icon="list" className="page-block" id="na-r" title="Extraction rules waiting" aside={<LoadedAt updatedAt={q.dataUpdatedAt} />}>
      <div className="grid">
        {err && <Banner label={err.title.toUpperCase()}>{err.detail}</Banner>}
        <Field id="na-r-note" label="Note for the rules decision (optional)" value={note} maxLength={500} onChange={(e) => setNote(e.target.value)} />
        <DataRegion state={deriveState({ loading: q.isLoading, error: q.error, hasData: !!q.data, empty: rows.length === 0, privateRoute: false })} what="rule versions" emptyHint="No extraction rules are waiting." onRetry={() => void q.refetch()}>
          <DataTable wide caption="Extraction rules waiting" rows={rows} rowKey={(v: AdminWebRuleT) => v.id} columns={[
            { key: "c", header: "Website", wrap: true, render: (v) => <span className="xs" data-testid="na-rule-site"><b>{v.connection?.name ?? "connection removed"}</b> · version {v.version} · written for {v.siteStartUrl ?? "no website"}{v.connection && v.stale ? <> · <b>now {v.connection.startUrl}</b></> : null}</span> }, { key: "x", header: "Decision", render: (v) => (
              <span className="row nowrap">
                <Button variant="primary" disabled={decide.isPending || !v.approvable} onClick={() => decide.mutate({ versionId: v.id, decision: "APPROVED", ...(note.trim() ? { note: note.trim() } : {}) })} aria-label={`Approve rules version ${v.version} of ${v.connection?.name ?? "a removed connection"}`}>Approve</Button>
                <Button disabled={decide.isPending} onClick={() => decide.mutate({ versionId: v.id, decision: "REJECTED", ...(note.trim() ? { note: note.trim() } : {}) })} aria-label={`Reject rules version ${v.version} of ${v.connection?.name ?? "a removed connection"}`}>Reject</Button>
              </span>
            ) },
            { key: "p", header: "Proposed by", hideOnMobile: true, render: (v) => <span className="xs">{v.ownProposal ? "you" : `administrator ${v.ownerRef}`} · {formatIst(v.createdAt)}</span> },
            { key: "h", header: "Fingerprint", hideOnMobile: true, render: (v) => <span className="xs mono" title={v.rulesSha256}>{v.rulesSha256.slice(0, 12)}</span> },
            { key: "s", header: "Status", wrap: true, render: (v) => (v.approvable ? <span className="badge b-neutral">waiting</span> : <span className="xs" data-testid="na-rule-blocked">{BLOCKED[v.blockedReason ?? ""] ?? "cannot be approved here"}</span>) }
            
          ]} />
        </DataRegion>
      </div>
    </RSection>
  );
}

/** Website terms decided so far: who approved (kept after a revocation) and who revoked, when and why (0080). */
function TermsHistory() {
  const q = useWebTermsHistory(), rows = q.data?.approvals ?? [];
  return (
    <RSection n={4} icon="history" className="page-block" id="na-h" title="Website terms decisions" aside={<LoadedAt updatedAt={q.dataUpdatedAt} />}>
      <DataRegion state={deriveState({ loading: q.isLoading, error: q.error, hasData: !!q.data, empty: rows.length === 0, privateRoute: false })} what="decisions" emptyHint="No website's terms have been decided yet." onRetry={() => void q.refetch()}>
        <DataTable wide caption="Website terms decisions" rows={rows} rowKey={(a: AdminNewsApprovalT) => a.id} columns={[
          { key: "w", header: "Website", wrap: true, render: (a) => { const w = website(a); return <span className="xs">{w ? <><b>{w.name}</b> {w.startUrl}</> : a.subject}</span>; } },
          { key: "s", header: "Status", render: (a) => <span className={`badge ${a.status === "APPROVED" ? "b-ok" : "b-na"}`}>{a.status.toLowerCase()}</span> },
          { key: "d", header: "Decided", wrap: true, render: (a) => <span className="xs" data-testid="na-hist-decided">{a.decidedAt ? `${formatIst(a.decidedAt)} by ${who(a.decidedBySelf, a.decidedByRef)}` : ""}{a.note ? ` · “${a.note}”` : ""}</span> },
          { key: "r", header: "Revoked", wrap: true, render: (a) => <span className="xs" data-testid="na-hist-revoked">{a.revokedAt ? `${formatIst(a.revokedAt)} by ${who(a.revokedBySelf, a.revokedByRef)}${a.revocationReason ? ` · ${a.revocationReason}` : ""}` : ""}</span> },
          { key: "e", header: "Reviewed terms", wrap: true, render: (a) => (a.status === "REJECTED" ? <span className="xs muted">—</span> : <TermsEvidenceSummary evidence={a.evidence} decidedBySource={a.decidedBySource} approvalId={a.id} admin />) },
        ]} />
      </DataRegion>
    </RSection>
  );
}

/** Administrators decide licence and paid-actor approvals here. They see the request (source or actor, frozen input, limits) and an opaque requester reference, never the requester's data. */
export function AdminNewsApprovalsScreen() {
  const q = useAdminNewsApprovals(), decide = useDecideNewsApproval(), [note, setNote] = useState("");
  // 0081: approving a website's terms records what was reviewed (the terms text, its version, when it was read) in the same decision
  const ev = useTermsEvidenceForm(), [termsFor, setTermsFor] = useState<AdminNewsApprovalT | null>(null), [read, setRead] = useState(false);
  const closeTerms = () => { setTermsFor(null); setRead(false); ev.reset(); };
  const approveTerms = () => { const body = ev.body(); if (termsFor && body) decide.mutate({ approvalId: termsFor.id, decision: "APPROVED", note: note.trim(), evidence: body }, { onSuccess: () => { closeTerms(); setNote(""); } }); };
  const rows = q.data?.approvals ?? [], err = decide.isError ? newsError(decide.error) : null;
  const kindOf = (a: AdminNewsApprovalT): "actor" | "website" | "licence" => (a.kind === "ACTOR" ? "actor" : website(a) ? "website" : "licence");
  const [kind, setKind] = useState<"all" | "actor" | "website" | "licence">("all"), [text, setText] = useState(""), needle = text.trim().toLowerCase();
  const shownN = rows.filter((a) => (kind === "all" || kindOf(a) === kind) && (!needle || a.subject.toLowerCase().includes(needle)));
  return (
    <>
      <PageHead eyebrow="Admin" title="News source approvals" art="news-intelligence" subtitle="Decide requests to use an uncertain-licence source or run a paid actor." status={<span className="badge b-neutral" title="Administration console: no private trader data">Admin console</span>}><p>Approve or reject requests to use a source whose licence is uncertain, a website&apos;s terms and extraction rules, or a paid Apify actor. Websites are set up in the <Link href="/integrations#web">Integration Hub (Web intelligence)</Link>.</p></PageHead>
      <RefToolbar label="Request filters" tabs={<FilterTabs label="Pending requests by kind" value={kind} onChange={setKind} items={[
        { id: "all", label: "All pending", count: q.data ? rows.length : null, tone: rows.length ? "pending" : "neutral" }, { id: "licence", label: "Licence", count: q.data ? rows.filter((a) => kindOf(a) === "licence").length : null, icon: "doc" },
        { id: "website", label: "Website terms", count: q.data ? rows.filter((a) => kindOf(a) === "website").length : null, icon: "globe" }, { id: "actor", label: "Paid actor", count: q.data ? rows.filter((a) => kindOf(a) === "actor").length : null, icon: "coins" },
      ]} />}><SearchBox id="na-q" label="Search requests" placeholder="Search requests…" value={text} onChange={setText} /></RefToolbar>
<RefSplit sideKind="Before approving" sideLabel="Before approving" side={<>
      <RSection n={5} icon="info" className="page-block" id="na-k" title="Before approving">
        <ul className="plain rows-gap small"><li><b>A licence or a website&apos;s terms</b><div className="muted">only if the publisher&rsquo;s terms permit automated collection for this use; read the terms page yourself</div></li><li><b>Extraction rules</b><div className="muted">only for the website the connection points at now</div></li><li><b>A paid actor</b><div className="muted">only if its input, output and cost limit are what you expect</div></li><li><b>Every decision</b><div className="muted">is recorded with your note and cannot be changed afterwards</div></li></ul>
      </RSection>
</>}>
      <GovernancePolicy />
      <RSection n={2} icon="inbox" className="page-block" id="na" title="Pending requests" aside={<LoadedAt updatedAt={q.dataUpdatedAt} />}>
        <div className="grid">
          <Banner tone="info" label="CHECK">Approve a licence only if the publisher&rsquo;s terms permit automated collection for this use. Approve an actor only if its input, output and cost cap are acceptable. UNKNOWN is not a yes.</Banner>
          {err && <Banner label={err.title.toUpperCase()}>{err.detail}</Banner>}
          <Field id="na-note" label="Note (recorded with the decision)" value={note} maxLength={500} hint={`Optional, except when approving a website's terms: then say what you checked (at least ${NOTE_MIN} characters).`} onChange={(e) => setNote(e.target.value)} />
          <DataRegion state={deriveState({ loading: q.isLoading, error: q.error, hasData: !!q.data, empty: rows.length === 0, privateRoute: false })} what="approval requests" emptyHint="No requests are waiting." onRetry={() => void q.refetch()}>
            <DataTable wide caption="Pending approval requests" rows={shownN} rowKey={(a: AdminNewsApprovalT) => a.id} columns={[
              { key: "w", header: "Requested", render: (a) => <span className="xs">{formatIst(a.requestedAt)}</span> },
              { key: "r", header: "Requester", hideOnMobile: true, render: (a) => <span className="xs">{a.requestedBySelf ? "you" : a.requesterRef}</span> },
              { key: "k", header: "For", render: (a) => (a.kind === "ACTOR" ? "Paid actor" : website(a) ? "Website terms" : "Licence") },
              { key: "s", header: "Subject", wrap: true, render: (a) => <b>{a.subject}</b> },
              { key: "d", header: "Details", wrap: true, render: (a) => {
                const w = website(a);
                if (a.kind === "ACTOR") return <span className="xs">cap {usd(a.maxCostUsd)} per run · {a.maxItems} items · {a.timeoutSecs}s · output {Object.entries(a.outputMap).map(([k, v]) => `${k}←${v}`).join(", ")} · input {JSON.stringify(a.permittedInput).slice(0, 300)}</span>;
                if (w) return <span className="xs" data-testid="na-website">{w.name ? <b>{w.name} </b> : null}{w.startUrl} · allowed: {w.domains} · terms page: <ExtLink href={w.termsUrl} />
                  {a.site && <> · <span data-testid="na-website-now">now: {a.site.startUrl ?? "no valid start page"} ({a.site.allowedDomains.join(", ")}), connection {a.site.adminState.toLowerCase()}</span></>}
                  {a.outdated && <> · <b data-testid="na-outdated">OUTDATED</b></>}</span>;
                if (a.subject === "web-crawl") return <span className="xs">This request does not name the website or its terms page (it was made before 21 Nov 2026): reject it, then request the review again in the Integration Hub.</span>;
                return <span className="xs">The source&rsquo;s terms must permit this use.</span>;
              } },
              { key: "x", header: "Decision", wrap: true, render: (a) => (
                <span className="grid">
                  <span className="row nowrap">
                    <Button variant="primary" disabled={decide.isPending || a.approvable === false || (a.subject === "web-crawl" && (!website(a) || note.trim().length < NOTE_MIN))} onClick={() => (a.subject === "web-crawl" ? setTermsFor(a) : decide.mutate({ approvalId: a.id, decision: "APPROVED", ...(note ? { note } : {}) }))} aria-label={`Approve ${a.subject}`}>{a.subject === "web-crawl" ? "Approve…" : "Approve"}</Button>
                    <Button disabled={decide.isPending} onClick={() => decide.mutate({ approvalId: a.id, decision: "REJECTED", ...(note ? { note } : {}) })} aria-label={`Reject ${a.subject}`}>Reject</Button>
                  </span>
                  {a.approvable === false && a.blockedReason && <span className="xs" data-testid="na-blocked">{BLOCKED[a.blockedReason]}</span>}
                </span>
              ) },
            ]} />
          </DataRegion>
        </div>
      </RSection>
      <Dialog open={termsFor !== null} onClose={() => { if (!decide.isPending) closeTerms(); }} title="Approve the website terms"
        actions={<Button variant="primary" disabled={decide.isPending || !(read && ev.valid && note.trim().length >= NOTE_MIN)} aria-busy={decide.isPending} onClick={approveTerms}>Approve</Button>}>
        {termsFor && (() => { const w = website(termsFor); return <>
          <p>Website: <b>{w?.name}</b> {w?.startUrl} ({w?.domains}). Terms page: {w ? <ExtLink href={w.termsUrl} /> : "not named"}.</p>
          <TermsEvidenceFields form={ev} idPrefix="na-terms" termsUrl={w?.termsUrl ?? null} />
          <p className="xs m-0">Your note: {note.trim().length >= NOTE_MIN ? <>“{note.trim()}”</> : <b>write what you checked in the Note field (at least {NOTE_MIN} characters) first</b>}</p>
          <label className="cluster small"><input type="checkbox" checked={read} onChange={(e) => setRead(e.target.checked)} /> I have read these terms, and they allow automated collection of headlines, links and short excerpts for research.</label>
          {decide.error && <p className="xs t-alert m-0" role="alert">{newsError(decide.error).detail}</p>}
        </>; })()}
      </Dialog>
      <RulesQueue />
      <TermsHistory />
</RefSplit>
    </>
  );
}
