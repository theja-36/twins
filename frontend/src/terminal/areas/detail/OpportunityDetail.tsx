"use client";
/**
 * One opportunity (terminal version of /opportunities/[id]; classic src/components/desk/OpportunityDetail.tsx). Read-only: no order, approval or size control exists here.
 * The content is the Opportunities area's drawer content (`CandidateBody`: the same hooks useCandidate, useResearchPackage and, for a trader, useDecisions), shown as a page.
 * FE-05: every link out goes only to a page the viewer's role may open (the registry's canView / canViewDetail); a trader's way back is Signals, never the admin-only list.
 */
import Link from "next/link";
import { useRouter } from "next/navigation";
import type { Role } from "@twins/api-contracts";
import { useCandidate } from "@/api/hooks";
import { feedDeniedNote } from "@/lib/marketFeed";
import { formatIst } from "@/lib/format";
import { entryText, instrumentLabel, num, targetsText } from "@/components/desk/parts";
import { EmptyState, ErrorState, Loading, PageHeader, Unavailable } from "@/ds/components";
import { mayOpen, mayOpenDetail } from "../approvals/shared";
import { CandidateBody } from "../opportunities/CandidateDrawer";
import "../opportunities/opportunities.css";
import "./detail.css";

/** The list a viewer goes back to: the first of these their role may open (ADMIN: All opportunities; TRADER: Signals). None: no back-link at all, rather than a dead one. */
const BACK: Array<[string, string]> = [["/opportunities", "← All opportunities"], ["/signals", "← Signals"]];
export function backLink(role: Role): { href: string; text: string } | null { const b = BACK.find(([href]) => mayOpen(role, href)); return b ? { href: b[0], text: b[1] } : null; }

export function OpportunityDetail({ id, role }: { id: string; role: Role }) {
  const q = useCandidate(id), d = q.data, c = d?.candidate, router = useRouter(), back = backLink(role);
  const st = (q.error as { status?: number } | null)?.status;
  return (
    <div className="dt-page" data-testid="opportunity-page">
      <PageHeader title={c ? instrumentLabel(c) : "Opportunity"}
        subtitle={c ? <span className="dt-facts"><span>{c.exchange} · <strong>{c.side}</strong></span><span>Entry <strong className="ds-num">{entryText(c)}</strong></span><span>Stop <strong className="ds-num">{num(c.stopLoss)}</strong></span><span>Targets <strong className="ds-num">{targetsText(c.targets)}</strong></span><span>Expires {formatIst(c.expiresAt)}</span></span> : "Proposal only: evidence first, no order, approval or size here."}
        actions={<div className="ds-toolbar">
          {back && <Link className="ds-btn ds-btn-sm ds-btn-ghost" href={back.href}>{back.text}</Link>}
          {c && mayOpenDetail(role, "/research") && <Link className="ds-btn ds-btn-sm" href={`/research/${c.id}`}>Research workspace</Link>}
          {c && role === "TRADER" && mayOpen(role, "/approvals") && <Link className="ds-btn ds-btn-sm ds-btn-primary" href="/approvals">Approval Center</Link>}
        </div>} />
      {q.isLoading ? <Loading /> : q.error && !d ? (
        st === 404 ? <EmptyState title="Opportunity not found">No opportunity with this id exists, or you cannot see it.</EmptyState>
          : st === 403 ? <Unavailable title="Not available" reason={feedDeniedNote(q.error, "This opportunity is not available to you.")} />
            : <ErrorState detail={(q.error as { message?: string }).message ?? "The service did not answer."} onRetry={() => void q.refetch()} />
      ) : d ? <CandidateBody d={d} role={role} updatedAt={q.dataUpdatedAt} onOpen={(next) => router.push(`/opportunities/${next}`)} /> : <Loading />}
    </div>
  );
}
