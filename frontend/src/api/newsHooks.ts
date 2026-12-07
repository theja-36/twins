"use client";
/**
 * Stage 10.4: Source Manager queries and mutations. Every control calls a real backend route through the same-origin relay; nothing here keeps credentials or changes state locally. Mutations re-read the affected lists so the screen
 * always shows server truth. Credentials are NOT handled here: they go through the Integration Hub's write-only credential endpoint.
 */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiFetch, getSessionRoute } from "./client";
import { ApiError } from "@/state/dataState";
import type { ActorDetailT, ActorStoreT, AdminNewsApprovalT, ApprovalEvidenceT, NewsApprovalT, NewsErrorsT, NewsRunT, NewsSourcesT } from "./newsTypes";
export type { ActorDetailT, ActorStoreT, AdminNewsApprovalT, ApprovalEvidenceT, NewsApprovalT, NewsErrorsT, NewsRunT, NewsSourceT, NewsSourcesT, TermsEvidenceT } from "./newsTypes";


const Q = { staleTime: 10_000, retry: false, refetchOnWindowFocus: false } as const;
export const useNewsSources = () => useQuery({ queryKey: ["news-sources"], queryFn: () => getSessionRoute<NewsSourcesT>("/news/sources"), ...Q });
export const useNewsRuns = (id: string | null) => useQuery({ queryKey: ["news-runs", id], enabled: id !== null, queryFn: () => getSessionRoute<{ runs: NewsRunT[] }>(`/news/connections/${id}/runs`), ...Q });
export const useNewsErrors = (id: string | null) => useQuery({ queryKey: ["news-errors", id], enabled: id !== null, queryFn: () => getSessionRoute<{ errors: NewsErrorsT[] }>(`/news/connections/${id}/errors`), ...Q });
/** 26 Nov 2026: Apify Store search and one Actor's details through the connection's own token. GET only, and only when the person searches or opens an Actor. Nothing runs. */
export const useActorStore = (id: string | null, q: string) => useQuery({ queryKey: ["actor-store", id, q], enabled: id !== null && q.trim().length >= 2, queryFn: () => getSessionRoute<ActorStoreT>(`/news/connections/${encodeURIComponent(id ?? "")}/actor-store?q=${encodeURIComponent(q.trim())}`), ...Q });
export const useActorDetail = (id: string | null, actor: string | null) => useQuery({ queryKey: ["actor-detail", id, actor], enabled: id !== null && actor !== null, queryFn: () => getSessionRoute<ActorDetailT>(`/news/connections/${encodeURIComponent(id ?? "")}/actor-store/detail?actor=${encodeURIComponent(actor ?? "")}`), ...Q });
export const useNewsApprovals = (id: string | null) => useQuery({ queryKey: ["news-approvals", id], enabled: id !== null, queryFn: () => getSessionRoute<{ approvals: NewsApprovalT[] }>(`/news/connections/${id}/approvals`), ...Q });
export const useAdminNewsApprovals = () => useQuery({ queryKey: ["admin-news-approvals"], queryFn: () => getSessionRoute<{ approvals: AdminNewsApprovalT[] }>("/admin/news-approvals"), ...Q });
/** 0081: one website terms approval's reviewed text with its references: the connection's owner reads it through the connection, an administrator through the admin route. Loaded only when asked for. */
export const useApprovalEvidence = (instanceId: string | null, approvalId: string | null) => useQuery({ queryKey: ["news-approval-evidence", instanceId, approvalId], enabled: instanceId !== null && approvalId !== null, queryFn: () => getSessionRoute<ApprovalEvidenceT>(`/news/connections/${encodeURIComponent(instanceId ?? "")}/approvals/${encodeURIComponent(approvalId ?? "")}/evidence`), ...Q });
export const useAdminTermsEvidence = (approvalId: string | null) => useQuery({ queryKey: ["admin-terms-evidence", approvalId], enabled: approvalId !== null, queryFn: () => getSessionRoute<ApprovalEvidenceT>(`/admin/web-terms/${encodeURIComponent(approvalId ?? "")}/evidence`), ...Q });

function useRefresh() { const qc = useQueryClient(); return () => { for (const k of ["news-sources", "news-runs", "news-errors", "news-approvals", "admin-news-approvals", "integration-instances", "integration-history", "web-sources", "web-source", "admin-web-terms-history", "admin-web-rules", "news-approval-evidence", "admin-terms-evidence" /* a website's terms are decided through these routes */]) void qc.invalidateQueries({ queryKey: [k] }); }; }
/** POST to a connection's news action: collect, runs/:runId/refresh, licence-request, actor-request, approvals/:approvalId/revoke. */
export const useNewsAction = () => { const r = useRefresh(); return useMutation<{ run?: NewsRunT; approval?: NewsApprovalT; created?: boolean }, ApiError, { id: string; path: string; body?: Record<string, unknown> }>({ mutationFn: (v) => apiFetch(`/api/session/news/connections/${encodeURIComponent(v.id)}/${v.path}`, { method: "POST", body: v.body ?? {} }), onSettled: r }); };
/** 0081: approving a website's terms also sends what was reviewed (the terms text, the version the page shows, when it was read). */
export interface TermsEvidenceBody { termsText: string; termsVersion: string; reviewedAt: string }
export const useDecideNewsApproval = () => { const r = useRefresh(); return useMutation<{ approval: NewsApprovalT }, ApiError, { approvalId: string; decision: "APPROVED" | "REJECTED"; note?: string; evidence?: TermsEvidenceBody }>({ mutationFn: (v) => apiFetch(`/api/session/admin/news-approvals/${encodeURIComponent(v.approvalId)}/decide`, { method: "POST", body: { decision: v.decision, ...(v.note ? { note: v.note } : {}), ...(v.evidence ?? {}) } }), onSettled: r }); };

const REASON: Record<string, string> = {
  licence_approval_required: "An administrator must approve this source's licence for your connection before it can be enabled or collected.", licence_not_available: "No licence is available for this source, so it cannot be used.", not_collectable: "This source has no permitted collection method.",
  disabled: "The connection is disabled. Enable it first.", disconnected: "The connection is disconnected.", not_configured: "Complete the configuration first.", not_approved: "Only an approved item can be revoked.", not_applicable: "That does not apply to this source.",
  terms_text: "Paste the full terms text you reviewed (200 to 200 000 characters of plain text).", terms_version: "Give the terms version or date as the page shows it, or \u201cnot stated\u201d.", reviewed_at: "Say when you read the terms (within the last 30 days).",
  terms_not_approved: "TWINS contacts a website only after an administrator has approved its terms.", terms_outdated: "The terms approval is for another website than the connection points at now.", terms_evidence_missing: "The terms approval has no reviewed terms text on record: request the review again.",
  run_not_recorded: "The run could not be recorded, so nothing was started.", not_started: "That run was never started with the provider.", no_credential_or_approval: "The credential or approval is no longer available.",
};
const CODES: Record<string, string> = {
  LICENCE_APPROVAL_REQUIRED: "Blocked: the licence for this source is not approved.", TOO_SOON: "Skipped: collected more recently than the allowed frequency.", BUDGET_EXCEEDED: "Blocked: this run could take spend past your monthly budget.", DAILY_RUN_LIMIT: "Blocked: today's run limit is reached.",
  PLATFORM_RUN_CAP: "Blocked: the approved cost cap exceeds the platform per-run cap.", ACTOR_NOT_APPROVED: "Blocked: this actor has no administrator approval.", NO_CREDENTIAL: "Blocked: no usable credential.", ALL_ITEMS_REJECTED: "Failed: every collected item was rejected, so nothing became evidence.",
  RATE_LIMITED: "The provider rate-limited the request.", TIMEOUT: "The request timed out.", NETWORK: "A network error occurred.", AUTH_FAILED: "The provider rejected the credential.", NOT_CONFIGURED: "Not configured.",
  MISSING_TIMESTAMP: "No publication time (never guessed)", INVALID_TIMESTAMP: "Unreadable publication time", TIMESTAMP_WITHOUT_ZONE: "Publication time has no time zone (never guessed; an administrator can declare the publisher's zone)", FUTURE_TIMESTAMP: "Publication time in the future", BAD_URL: "Not a safe public https URL", MISSING_HEADLINE: "No headline", URL_HOST_NOT_ALLOWED: "Host not allowed for this source",
  DUPLICATE_IN_BATCH: "Duplicate in the same collection", NOT_RELEVANT: "Did not match your keywords", TOO_MANY_ITEMS: "Over the item limit", LEDGER_REJECTED: "Rejected by the evidence ledger", ANNOTATION_FAILED: "Stored as evidence, but naming its companies and event failed (retried later)",
};
export const newsCode = (c: string | null): string => (c ? CODES[c] ?? c : "");
export const newsError = (e: unknown): { title: string; detail: string } => {
  if (!(e instanceof ApiError)) return { title: "Something went wrong", detail: "The request could not be completed. Reload to see the current state." };
  const why = e.reasons.map((r) => REASON[r] ?? r).join(" ");
  if (e.status === 409) return { title: "Not possible in the current state", detail: why || "The current state does not allow this." };
  if (e.status === 422) return { title: "Check your input", detail: why || "The request was refused as invalid." };
  if (e.status === 404) return { title: "Not found", detail: "This item does not exist, or it is not yours." };
  if (e.status === 503) return { title: "Not available right now", detail: why || "The service is temporarily unavailable. Nothing was changed." };
  return { title: "Request failed", detail: why || "The action could not be completed. Reload to see the current state." };
};
