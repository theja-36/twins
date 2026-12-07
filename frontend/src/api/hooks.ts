"use client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { ChooseContractBodyT, ContractChoicesT, ContractChosenT } from "./contractTypes";
import type { TraderActivityT, TraderCreatedT, TraderPortfolioT, AccessCodeIssuedT, AccountProfileT, AccountRequestT, AdministratorInvitedT, AdministratorT, DeliveryT, InvitationT, RequestDecidedT, TraderGroupT, AdminDistributionsT, AdminTradersT, OwnTraderPolicyT, TraderActiveT, TraderPolicyBodyT, TraderPolicySetT, TraderSignalsT } from "./traderTypes";
import { useRouter } from "next/navigation";
import { useEffect } from "react";
import type { AccountsResponse, MeResponse, PublicUser } from "@twins/api-contracts";
import { ApiError } from "@/state/dataState";
import { apiFetch, getSessionRoute } from "./client";

/** The session probe: polled every minute; a 401 ends the session (all cached data dropped, back to sign-in). */
export function useSession(initial: PublicUser) {
  const router = useRouter(), qc = useQueryClient();
  const q = useQuery({ queryKey: ["me"], queryFn: () => apiFetch<MeResponse>("/api/auth/me"), initialData: { user: initial }, refetchInterval: 60_000, retry: false });
  useEffect(() => { if (q.error instanceof ApiError && q.error.status === 401) { qc.clear(); router.replace(initial.role === "ADMIN" ? "/login?expired=1&as=admin" : "/login?expired=1"); } }, [q.error, qc, router, initial.role]); // an administrator returns to the e-mail and password form
  return q.data.user;
}
/** D34/D43: the signed-in person's own public facts (Trader ID or Admin ID, their administrator's Admin ID, verified e-mail, platform-owner flag, how they sign in), from the same session probe. */
export const useAccountProfile = () => useQuery({ queryKey: ["me", "profile"], queryFn: () => apiFetch<{ profile?: AccountProfileT }>("/api/auth/me"), retry: false, staleTime: 60_000, select: (d) => d.profile ?? null });
/** "Sign out everywhere else": every other session of this person ends; this one stays. */
export function useSignOutOthers() { return useMutation<{ revoked: number }, ApiError, void>({ mutationFn: () => apiFetch<{ revoked: number }>("/api/auth/sessions/revoke-others", { method: "POST", body: {} }) }); }
export function useAccounts() { return useQuery({ queryKey: ["accounts"], queryFn: () => getSessionRoute<AccountsResponse>("/accounts") }); }
export async function signOut(): Promise<void> { try { await apiFetch<null>("/api/auth/logout", { method: "POST" }); } catch { /* the server clears the cookies even when the backend is unreachable; a failure here is shown by staying signed in */ throw new ApiError(503, "DEPENDENCY_UNAVAILABLE", "sign-out failed"); } }

// ── Stage 09.3A reads. Every hook reads through the BFF relay allow-list; none writes. Query strings carry only catalogue-declared keys. ──
import type { ApprovalsResponse, CandidateDetailResponse, CandidatesResponse, ChannelsResponse, DecisionsResponse, PositionsResponse, ResearchPackageAbsentResponse, ResearchPackageResponse, ScansResponse } from "@twins/api-contracts";
const qs = (o: Record<string, string | number | undefined>): string => { const p = new URLSearchParams(); for (const [k, v] of Object.entries(o)) if (v !== undefined && v !== "") p.set(k, String(v)); const s = p.toString(); return s ? `?${s}` : ""; };
const READ = { retry: false, staleTime: 15_000 } as const;
export function useCandidates(f: { source?: string; state?: string; limit: number; offset: number }) { return useQuery({ queryKey: ["candidates", f], queryFn: () => getSessionRoute<CandidatesResponse>(`/opportunities/candidates${qs(f)}`), placeholderData: (prev) => prev, ...READ }); }
export function useCandidate(id: string) { return useQuery({ queryKey: ["candidate", id], queryFn: () => getSessionRoute<CandidateDetailResponse>(`/opportunities/candidates/${id}`), ...READ }); }
export function useScans(limit = 5) { return useQuery({ queryKey: ["scans", limit], queryFn: () => getSessionRoute<ScansResponse>(`/opportunities/scans${qs({ limit })}`), ...READ }); }
export function useResearchPackage(candidateId: string) { return useQuery({ queryKey: ["research-package", candidateId], queryFn: () => getSessionRoute<ResearchPackageResponse | ResearchPackageAbsentResponse>(`/research/candidates/${candidateId}/package`), ...READ }); }
export function useChannels(limit = 50) { return useQuery({ queryKey: ["channels", limit], queryFn: () => getSessionRoute<ChannelsResponse>(`/intelligence/channels${qs({ limit })}`), ...READ }); }
/** Trader-only (private routes): an ADMIN would receive 404, so callers pass `enabled: false` for them. */
export function useApprovals(enabled = true) { return useQuery({ queryKey: ["approvals"], queryFn: () => getSessionRoute<ApprovalsResponse>("/approvals"), enabled, ...READ }); }
export function useDecisions(limit: number, enabled = true) { return useQuery({ queryKey: ["decisions", limit], queryFn: () => getSessionRoute<DecisionsResponse>(`/decisions${qs({ limit })}`), enabled, ...READ }); }
export function useOpenPositions(limit = 10, enabled = true) { return useQuery({ queryKey: ["positions", "OPEN", limit], queryFn: () => getSessionRoute<PositionsResponse>(`/execution/positions${qs({ status: "OPEN", limit })}`), enabled, ...READ }); }

/** D22: the option contracts the feed owner may choose for a scanner candidate on an index, and the choice itself (a new candidate; nothing is ordered). Read only when the panel is opened. */
export const useContractChoices = (candidateId: string, enabled: boolean) => useQuery({ queryKey: ["contract-choices", candidateId], enabled, queryFn: () => getSessionRoute<ContractChoicesT>(`/opportunities/candidates/${candidateId}/contracts`), staleTime: 0, retry: false });
export function useChooseContract(candidateId: string) {
  const qc = useQueryClient();
  return useMutation<ContractChosenT, ApiError, ChooseContractBodyT>({ mutationFn: (b) => apiFetch<ContractChosenT>(`/api/session/opportunities/candidates/${candidateId}/contract`, { method: "POST", body: b }), onSuccess: () => { void qc.invalidateQueries(); } });
}

/** D27: the opportunities an administrator distributed to this trader (trader only), and the policy that decides them. */
export const useSignals = (limit = 50) => useQuery({ queryKey: ["signals", limit], queryFn: () => getSessionRoute<TraderSignalsT>(`/signals${qs({ limit })}`), ...READ });
export const useOwnTraderPolicy = () => useQuery({ queryKey: ["trader-policy"], queryFn: () => getSessionRoute<OwnTraderPolicyT>("/trader/policy"), ...READ });
/** D27/D28: administrator views and actions on traders. Every write is checked again by the server and the database doors. */
export const useAdminTraders = () => useQuery({ queryKey: ["admin-traders"], queryFn: () => getSessionRoute<AdminTradersT>("/admin/traders"), ...READ });
export const useAdminDistributions = (o: { limit?: number; userId?: string; outcome?: "DISTRIBUTED" | "WITHHELD" } = {}) => useQuery({ queryKey: ["admin-distributions", o], queryFn: () => getSessionRoute<AdminDistributionsT>(`/admin/distributions${qs({ limit: o.limit ?? 50, userId: o.userId, outcome: o.outcome })}`), ...READ });
export function useSetTraderActive(traderId: string) {
  const qc = useQueryClient();
  return useMutation<TraderActiveT, ApiError, { active: boolean }>({ mutationFn: (b) => apiFetch<TraderActiveT>(`/api/session/admin/traders/${traderId}/active`, { method: "POST", body: b }), onSuccess: () => { void qc.invalidateQueries({ queryKey: ["admin-traders"] }); void qc.invalidateQueries({ queryKey: ["admin-trader-activity"] }); } });
}
export function useSetTraderPolicy(traderId: string) {
  const qc = useQueryClient();
  return useMutation<TraderPolicySetT, ApiError, TraderPolicyBodyT>({ mutationFn: (b) => apiFetch<TraderPolicySetT>(`/api/session/admin/traders/${traderId}/policy`, { method: "POST", body: b }), onSuccess: () => { void qc.invalidateQueries({ queryKey: ["admin-traders"] }); void qc.invalidateQueries({ queryKey: ["admin-trader-activity"] }); } });
}

/** D29 groups (administrators). Each write is checked again by the server and the database doors. */
export const useTraderGroups = () => useQuery({ queryKey: ["admin-trader-groups"], queryFn: () => getSessionRoute<{ groups: TraderGroupT[] }>("/admin/trader-groups"), ...READ });
const adminPost = <T,>(path: string, body: unknown): Promise<T> => apiFetch<T>(`/api/session${path}`, { method: "POST", body });
export function useCreateGroup() { const qc = useQueryClient(); return useMutation<{ id: string }, ApiError, { name: string; description?: string }>({ mutationFn: (b) => adminPost("/admin/trader-groups", b), onSuccess: () => { void qc.invalidateQueries({ queryKey: ["admin-trader-groups"] }); } }); }
export function useGroupMember(groupId: string) { const qc = useQueryClient(); return useMutation<unknown, ApiError, { memberId: string; add: boolean }>({ mutationFn: (b) => adminPost(`/admin/trader-groups/${groupId}/members`, b), onSuccess: () => { void qc.invalidateQueries({ queryKey: ["admin-trader-groups"] }); } }); }
export function useGroupPolicy(groupId: string) { const qc = useQueryClient(); return useMutation<{ applied: Array<{ userId: string; version: number }> }, ApiError, TraderPolicyBodyT>({ mutationFn: (b) => adminPost(`/admin/trader-groups/${groupId}/policy`, b), onSuccess: () => { void qc.invalidateQueries({ queryKey: ["admin-traders"] }); void qc.invalidateQueries({ queryKey: ["admin-trader-activity"] }); } }); }
/** D44/D45: the account requests addressed to me (the platform owner also sees administrator requests), and their decisions. Approval e-mails the credentials; none is returned here. */
export const useAccountRequests = () => useQuery({ queryKey: ["admin-account-requests"], queryFn: () => getSessionRoute<{ requests: AccountRequestT[]; delivery: DeliveryT["channel"] }>("/admin/account-requests"), ...READ });
const refreshPeople = (qc: ReturnType<typeof useQueryClient>): void => { for (const k of ["admin-account-requests", "admin-traders", "admin-administrators", "admin-trader-activity"]) void qc.invalidateQueries({ queryKey: [k] }); }; // D51: every change to a person shows in their activity at once
export function useDecideRequest() {
  const qc = useQueryClient();
  return useMutation<RequestDecidedT, ApiError, { id: string; kind: "TRADER" | "ADMIN"; approve: boolean; reason?: string }>({
    mutationFn: ({ id, kind, approve, reason }) => adminPost(`/admin/account-requests/${id}/${approve ? "approve" : "reject"}`, approve ? { kind } : { kind, reason }), onSuccess: () => refreshPeople(qc) });
}
/** D43: a new Access Code for one of my traders (the old one stops working; their sessions end). The code goes only to the trader's e-mail. */
/** D51 (migration 0085): create a trader directly, revoke an Access Code without a new one, disable (revoke + suspend), correct the name, and the activity of one trader / of all my traders. */
export interface CreateTraderBody { email: string; displayName: string; active: boolean; policy?: TraderPolicyBodyT; codeValidDays?: number | null }
export function useCreateTrader() { const qc = useQueryClient(); return useMutation<TraderCreatedT, ApiError, CreateTraderBody>({ mutationFn: (b) => adminPost("/admin/traders", b), onSuccess: () => { refreshPeople(qc); void qc.invalidateQueries({ queryKey: ["admin-trader-activity"] }); } }); }
export function useRevokeAccessCode() { const qc = useQueryClient(); return useMutation<{ id: string; status: "REVOKED"; sessionsRevoked: number; note: string }, ApiError, { id: string; reason: string }>({ mutationFn: (b) => adminPost(`/admin/traders/${b.id}/access-code/revoke`, { reason: b.reason }), onSuccess: () => { refreshPeople(qc); void qc.invalidateQueries({ queryKey: ["admin-trader-activity"] }); } }); }
export function useDisableTrader() { const qc = useQueryClient(); return useMutation<{ id: string; isActive: false; codeRevoked: boolean; sessionsRevoked: number; note: string }, ApiError, { id: string; reason: string }>({ mutationFn: (b) => adminPost(`/admin/traders/${b.id}/disable`, { reason: b.reason }), onSuccess: () => { refreshPeople(qc); void qc.invalidateQueries({ queryKey: ["admin-trader-activity"] }); } }); }
export function useRenameTrader() { const qc = useQueryClient(); return useMutation<{ id: string; displayName: string; changed: boolean }, ApiError, { id: string; displayName: string }>({ mutationFn: (b) => adminPost(`/admin/traders/${b.id}/profile`, { displayName: b.displayName }), onSuccess: () => { refreshPeople(qc); void qc.invalidateQueries({ queryKey: ["admin-trader-activity"] }); } }); }
export const useTraderActivity = (traderUserId: string | null) => useQuery({ queryKey: ["admin-trader-activity", traderUserId], enabled: !!traderUserId, queryFn: () => getSessionRoute<{ traderId: string; events: TraderActivityT[] }>(`/admin/traders/${traderUserId}/activity?limit=50`), ...READ });
/** D53: read-only; the server records each read in the trader's activity, so it is fetched only when the administrator opens the section. */
export const useTraderPortfolio = (traderUserId: string | null) => useQuery({ queryKey: ["admin-trader-portfolio", traderUserId], enabled: !!traderUserId, queryFn: () => getSessionRoute<TraderPortfolioT>(`/admin/traders/${traderUserId}/portfolio`), ...READ, staleTime: 60_000 });
export const useRecentTraderActivity = () => useQuery({ queryKey: ["admin-trader-activity", "recent"], queryFn: () => getSessionRoute<{ events: TraderActivityT[] }>("/admin/trader-activity?limit=20"), ...READ });
/** D43/D52: a new Access Code, optionally valid for N days. The answer carries the code ONCE for the issuing administrator; the screen keeps it in memory only until it is closed. */
export function useReissueAccessCode() { const qc = useQueryClient(); return useMutation<AccessCodeIssuedT, ApiError, { id: string; validDays?: number | null }>({ mutationFn: (b) => adminPost(`/admin/traders/${b.id}/access-code`, b.validDays ? { validDays: b.validDays } : {}), onSuccess: () => refreshPeople(qc) }); }
/** D34: administrators and the owner's pre-authorizations of an e-mail (the platform owner only; anyone else gets 403 from the server). */
export interface InviteBody { email: string; displayName?: string; expiresInHours?: number; sendEmail?: boolean }
export const useAdministrators = (enabled = true) => useQuery({ queryKey: ["admin-administrators"], enabled, queryFn: () => getSessionRoute<{ administrators: AdministratorT[]; invitations: InvitationT[]; delivery: DeliveryT["channel"] }>("/admin/administrators"), ...READ });
export function useInviteAdministrator() { const qc = useQueryClient(); return useMutation<AdministratorInvitedT, ApiError, InviteBody>({ mutationFn: (b) => adminPost("/admin/administrators/invitations", b), onSuccess: () => refreshPeople(qc) }); }
/** Ends every session of another account (an administrator for a trader; the owner for an administrator). */
export function useRevokeSessions() { const qc = useQueryClient(); return useMutation<{ id: string; revoked: number }, ApiError, string>({ mutationFn: (id) => adminPost(`/admin/users/${id}/sessions/revoke`, {}), onSuccess: () => { void qc.invalidateQueries({ queryKey: ["admin-trader-activity"] }); } }); }
export function useRevokeInvitation() { const qc = useQueryClient(); return useMutation<unknown, ApiError, string>({ mutationFn: (id) => adminPost(`/admin/invitations/${id}/revoke`, {}), onSuccess: () => refreshPeople(qc) }); }
