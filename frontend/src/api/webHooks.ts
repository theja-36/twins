"use client";
/**
 * Web Intelligence (Crawlee): queries and mutations. Every control calls a real backend route through the same-origin relay; nothing is crawled or decided in the browser. Mutations re-read the affected lists so the
 * screen always shows server truth (a crawl runs in the worker; its job row is what the screen follows).
 */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiFetch, getSessionRoute } from "./client";
import { ApiError } from "@/state/dataState";
import type { AdminWebGovernanceT, AdminWebRulesT, AdminWebTermsHistoryT, WebJobDetailT, WebJobT, WebPreviewT, WebProposeT, WebSourceDetailT, WebSourcesT, WebVersionT } from "./webTypes";
export type { AdminWebGovernanceT, AdminWebRuleT, AdminWebRulesT, AdminWebTermsHistoryT, WebJobDetailT, WebJobT, WebPreviewT, WebProposeT, WebQueueT, WebSourceDetailT, WebSourceRowT, WebSourcesT, WebTermsT, WebVersionT } from "./webTypes";

const Q = { staleTime: 5_000, retry: false, refetchOnWindowFocus: false } as const;
export const useWebSources = () => useQuery({ queryKey: ["web-sources"], queryFn: () => getSessionRoute<WebSourcesT>("/web/sources"), ...Q });
export const useWebSource = (id: string | null) => useQuery({ queryKey: ["web-source", id], enabled: id !== null, queryFn: () => getSessionRoute<WebSourceDetailT>(`/web/sources/${id}`), ...Q });
export const useWebJob = (id: string | null) => useQuery({ queryKey: ["web-job", id], enabled: id !== null, queryFn: () => getSessionRoute<WebJobDetailT>(`/web/jobs/${id}`), ...Q });

function useRefresh() { const qc = useQueryClient(); return () => { for (const k of ["web-sources", "web-source", "web-job", "integration-instances", "news-sources", "news-approvals", "admin-news-approvals", "admin-web-rules", "admin-web-governance", "admin-web-terms-history"]) void qc.invalidateQueries({ queryKey: [k] }); }; }
// 0080 website governance (administrator screens): the owner's policy, the second administrator's rules queue, the history of website-terms decisions
export const useWebGovernance = () => useQuery({ queryKey: ["admin-web-governance"], queryFn: () => getSessionRoute<AdminWebGovernanceT>("/admin/web-governance"), ...Q });
export const useAdminWebRules = () => useQuery({ queryKey: ["admin-web-rules"], queryFn: () => getSessionRoute<AdminWebRulesT>("/admin/web-rules"), ...Q });
export const useWebTermsHistory = () => useQuery({ queryKey: ["admin-web-terms-history"], queryFn: () => getSessionRoute<AdminWebTermsHistoryT>("/admin/web-terms/history"), ...Q });
const post = <T,>(path: string, body: Record<string, unknown>) => apiFetch<T>(`/api/session/web/${path}`, { method: "POST", body });
const enc = encodeURIComponent;
export const useWebPreview = () => useMutation<WebPreviewT, ApiError, { sourceId: string; rules?: Record<string, unknown>; versionId?: string }>({ mutationFn: (v) => post(`sources/${enc(v.sourceId)}/preview`, { ...(v.rules ? { rules: v.rules } : {}), ...(v.versionId ? { versionId: v.versionId } : {}) }) });
export const useWebPropose = () => { const r = useRefresh(); return useMutation<WebProposeT, ApiError, { sourceId: string; rules: Record<string, unknown>; note?: string; basedOnVersion?: number }>({ mutationFn: (v) => post(`sources/${enc(v.sourceId)}/versions`, { rules: v.rules, ...(v.note ? { note: v.note } : {}), ...(v.basedOnVersion ? { basedOnVersion: v.basedOnVersion } : {}) }), onSettled: r }); };
export const useWebDecide = () => { const r = useRefresh(); return useMutation<{ version: WebVersionT }, ApiError, { sourceId: string; versionId: string; decision: "APPROVED" | "REJECTED"; note?: string }>({ mutationFn: (v) => post(`sources/${enc(v.sourceId)}/versions/${enc(v.versionId)}/decide`, { decision: v.decision, ...(v.note ? { note: v.note } : {}) }), onSettled: r }); };
export const useWebCrawl = () => { const r = useRefresh(); return useMutation<{ job: WebJobT; created?: boolean; reason?: string; queued?: boolean }, ApiError, { sourceId: string; idempotencyKey: string }>({ mutationFn: (v) => post(`sources/${enc(v.sourceId)}/crawl`, { idempotencyKey: v.idempotencyKey }), onSettled: r }); };
export const useWebResume = () => { const r = useRefresh(); return useMutation<{ resumed: boolean; previousHold: string }, ApiError, { sourceId: string; note: string }>({ mutationFn: (v) => post(`sources/${enc(v.sourceId)}/resume`, { note: v.note }), onSettled: r }); };
export const useWebJobAction = () => { const r = useRefresh(); return useMutation<{ job: WebJobT; created?: boolean; queued?: boolean }, ApiError, { jobId: string; action: "retry" | "cancel" | "replay"; idempotencyKey?: string }>({ mutationFn: (v) => post(`jobs/${enc(v.jobId)}/${v.action}`, v.action === "replay" ? { idempotencyKey: v.idempotencyKey } : {}), onSettled: r }); };

const REASON: Record<string, string> = {
  licence_approval_required: "An administrator must approve the website's terms for this connection first.", rules_approval_required: "Approve a version of the extraction rules first.", source_on_hold: "The source is on hold: review it, then resume it.",
  disabled: "Turn the connection on first.", disconnected: "Reconnect the connection first.", not_configured: "Complete the connection settings first.", draft_exists: "A draft version is already waiting: approve or reject it first.",
  second_admin_required: "A second administrator must approve this (website governance policy): another administrator decides it in News Source Approvals.", stale_rules: "These rules were written for a website the connection no longer points at: reject them and propose rules for the current website.",
  outdated_request: "This request is for a website the connection no longer points at: reject it, then request a review of the current website.", connection_gone: "The website connection of this request no longer exists.", rules_invalid: "These rules do not validate against the connection's current allowed domains.", unchanged: "The policy already says that.", terms_snapshot_missing: "This request does not name the website and its terms page: reject it and request the review again.",
  not_retryable: "Only a job waiting to retry can be retried now.", not_cancellable: "Only a waiting job can be cancelled; a running crawl finishes or times out.", not_finished: "Only a finished job can be replayed.", not_on_hold: "The source is not on hold.",
  bad_allowlist: "The connection's allowed domains are not valid: correct them in the connection settings.", LICENCE_APPROVAL_REQUIRED: "An administrator must approve the website's terms first.", RULES_APPROVAL_REQUIRED: "Approve a version of the extraction rules first.",
};
/** Plain text for the codes a crawl, a job or a page can carry. Unknown codes are shown as given, never hidden. */
const CODES: Record<string, string> = {
  SUCCEEDED: "Collected", PARTIAL: "Collected, some items rejected", NO_NEW_ITEMS: "Nothing new", STRUCTURE_CHANGED: "The site changed shape: held for review", EXTRACTION_FAILING: "The rules do not match the site: held for review",
  BLOCKED_BY_SITE: "The site showed a challenge or CAPTCHA: stopped, never bypassed", ACCESS_DENIED: "The site refused access (login or permission): stopped", ROBOTS_DISALLOWED: "robots.txt does not allow it: stopped", POLICY_BLOCKED: "Refused by the network policy (allowlist or private address)",
  RATE_LIMITED: "The site asked us to slow down (HTTP 429): retried later", START_UNREACHABLE: "The start page could not be fetched: retried later", TIMEOUT: "The crawl ran out of time: retried later", BYTE_BUDGET: "Stopped at the data limit for one crawl",
  BROWSER_ENGINE_UNAVAILABLE: "Browser rendering is not installed on this server", CANCELLED: "Cancelled", WORKER_ERROR: "The worker failed unexpectedly: retried later", DOMAIN_BUSY: "Another worker was crawling this website: retried later", SOURCE_DISABLED: "Not run: the connection is off", RULES_NOT_APPROVED: "Not run: the rules are no longer approved",
  LICENCE_APPROVAL_REQUIRED: "Not run: the website's terms are not approved", lease_expired: "The worker stopped mid-crawl: re-offered", EVIDENCE_NEW: "New evidence", EVIDENCE_DUPLICATE: "Already in evidence", NOT_MODIFIED: "Unchanged (304)", UNCHANGED: "Unchanged",
  CHANGED_AFTER_EVIDENCE: "Changed after it became evidence (evidence kept as it was)", LINKS_FOUND: "Links found", ITEMS_FOUND: "Items found", NOT_RELEVANT: "Did not match the keywords", EXTRACTION_FAILED: "Could not extract", REJECTED: "Rejected", FETCH_FAILED: "Could not fetch", NOT_HTML: "Not a web page",
  MISSING_TITLE: "No headline found", MISSING_PUBLISHEDAT: "No publication time found (never guessed)", MISSING_HEADLINE: "No headline", MISSING_TIMESTAMP: "No publication time (never guessed)", INVALID_TIMESTAMP: "Unreadable publication time", TIMESTAMP_WITHOUT_ZONE: "Publication time has no time zone (never guessed; an administrator can declare the publisher's zone)", TITLE_TOO_SHORT: "Headline shorter than the minimum",
  LISTING_HAS_NO_LINKS: "the listing page has no article links any more", LISTING_HAS_NO_ITEMS: "the listing page has no items any more",
  HOST_NOT_ALLOWED: "Host not on the allowlist", PRIVATE_ADDRESS: "Private or local address", ROBOTS: "Disallowed by robots.txt", CHALLENGE_PAGE: "Challenge page", NO_LINKS: "No article links found", NO_ITEMS: "No items found", RESPONSE_TOO_LARGE: "Response too large",
};
export const webCode = (c: string | null | undefined): string => { if (!c) return ""; if (CODES[c]) return CODES[c] as string; const m = /^REQUIRED_FIELDS_MISSING_(\d+)_OF_(\d+)$/.exec(c); if (m) return `headline or publication time missing on ${m[1]} of ${m[2]} pages`; return /^HTTP_(\d{3})$/.test(c) ? `HTTP ${c.slice(5)}` : c.replaceAll("_", " ").toLowerCase(); };
export const webError = (e: unknown): { title: string; detail: string } => {
  if (!(e instanceof ApiError)) return { title: "Something went wrong", detail: "The request could not be completed. Reload to see the current state." };
  const why = e.reasons.map((r) => REASON[r] ?? r).join(" ");
  if (e.status === 409) return { title: "Not possible right now", detail: why || "The current state does not allow this." };
  if (e.status === 422) return { title: "Check the rules", detail: why || "The request was refused as invalid." };
  if (e.status === 429) return { title: "Please wait", detail: "A preview is already running or was run seconds ago." };
  if (e.status === 404) return { title: "Not found", detail: "This item does not exist, or it is not yours." };
  return { title: "Request failed", detail: why || "The action could not be completed. Reload to see the current state." };
};
export const useSetWebGovernance = () => { const r = useRefresh(); return useMutation<AdminWebGovernanceT, ApiError, { requireSecondAdmin: boolean; reason: string }>({ mutationFn: (v) => apiFetch(`/api/session/admin/web-governance`, { method: "POST", body: { requireSecondAdmin: v.requireSecondAdmin, reason: v.reason } }), onSettled: r }); };
export const useAdminDecideWebRules = () => { const r = useRefresh(); return useMutation<{ version: WebVersionT }, ApiError, { versionId: string; decision: "APPROVED" | "REJECTED"; note?: string }>({ mutationFn: (v) => apiFetch(`/api/session/admin/web-rules/${encodeURIComponent(v.versionId)}/decide`, { method: "POST", body: { decision: v.decision, ...(v.note ? { note: v.note } : {}) } }), onSettled: r }); };
